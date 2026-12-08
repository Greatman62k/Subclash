// The refresh schedule of a finished result while its edition is still open.
// No browser APIs in here, and two layers:
//   - `pollNext` is the pure core: (state, event, now, visible) in, the next
//     state and what to do about it (start a fetch, clear / arm / keep the
//     timer) out. Every rule below lives in it, and it is tested as a table.
//   - `createPoll` is a thin shell that holds the state, the timer handle and
//     the in-flight promise, and does what `pollNext` says. The clock, timers,
//     visibility and random source are passed in, so the shell is tested on a
//     fake clock too (`refresh-schedule.test.ts`).
//
// What it does, in one place:
//   - the waits between refreshes grow (15 s, 30 s, 60 s, then 2 minutes), so a
//     result left open costs the server less the longer it sits there;
//   - nothing runs while the page is hidden, and coming back refreshes only if
//     the last fetch is old enough;
//   - at most one refresh is in flight, and the next wait starts when it ends.

import { jittered } from './errors';

/** The wait before the first refresh, and the base that every later wait doubles from. */
export const POLL_FIRST_MS = 15_000;

/** The waits stop growing here. With the +/-20% spread a wait at the ceiling is 96 to 144 seconds. */
export const POLL_MAX_MS = 120_000;

/** Coming back to a hidden page refreshes at once only if the last fetch started at least this long ago. */
export const VISIBLE_MIN_GAP_MS = 30_000;

/**
 * The wait before refresh number `step` (0 is the first): 15 s, 30 s, 60 s,
 * then 120 s from then on, each spread by +/-20% so players who finished
 * together drift apart instead of asking at the same moment.
 */
export const pollWaitMs = (step: number, random: () => number = Math.random): number =>
  jittered(Math.min(POLL_MAX_MS, POLL_FIRST_MS * 2 ** step), 0.2, random);

/** What the pure core knows about a schedule. Plain data, so a test can build any state it wants. */
export type PollState = {
  /** How many refreshes this schedule has started, however they were triggered. Picks the next wait. */
  step: number;
  /** When the last refresh started (or when the schedule did). The gap on return is measured from it. */
  lastFetchAt: number;
  inFlight: boolean;
  stopped: boolean;
  /** A wait is running (the shell holds a timer for it). */
  waiting: boolean;
};

/**
 * What can happen to a schedule. `visibility` is a `visibilitychange` of the
 * page (whether it is shown or hidden now comes in with `PollInput`), `timer`
 * is the wait ending, `settled` is the refresh ending (however it ended).
 */
export type PollEvent = 'start' | 'stop' | 'timer' | 'settled' | 'visibility';

export type PollInput = { now: number; visible: boolean };

/**
 * What the shell must do after an event. `timer`: `clear` drops any running
 * wait, `arm` drops it and starts a new one of `pollWaitMs(state.step)`, `keep`
 * leaves a running wait alone. `fetch`: start a refresh now (the state already
 * says one is in flight). A fetch always comes with `clear`: the next wait
 * starts when the refresh ends.
 */
export type PollStep = { state: PollState; fetch: boolean; timer: 'clear' | 'arm' | 'keep' };

export const initialPollState = (now: number): PollState => ({
  step: 0,
  lastFetchAt: now,
  inFlight: false,
  stopped: false,
  waiting: false,
});

const idle = (state: PollState): PollStep => ({ state: { ...state, waiting: false }, fetch: false, timer: 'clear' });

/** Start a wait, unless the schedule is over, a refresh is running (it re-arms when it ends) or the page is hidden. */
const arm = (state: PollState, { visible }: PollInput): PollStep =>
  state.stopped || state.inFlight || !visible
    ? idle(state)
    : { state: { ...state, waiting: true }, fetch: false, timer: 'arm' };

/** Start a refresh, under the same three refusals as `arm`. */
const fetchNow = (state: PollState, { now, visible }: PollInput): PollStep =>
  state.stopped || state.inFlight || !visible
    ? idle(state)
    : {
        state: { ...state, waiting: false, inFlight: true, lastFetchAt: now, step: state.step + 1 },
        fetch: true,
        timer: 'clear',
      };

/**
 * The whole schedule as one pure function. Rules:
 *   - A refresh starts only while the page is visible, and never while another
 *     is in flight or after `stop`.
 *   - The wait for the next one starts when the last one ends, and its length
 *     depends on how many refreshes this schedule has started, not on how long
 *     the page was hidden.
 *   - Hiding the page drops the pending wait. Showing it again refreshes at
 *     once if the last refresh started at least `VISIBLE_MIN_GAP_MS` ago, and
 *     otherwise waits again, unless a wait is already running (a repeated
 *     "visible" event must not push the pending one back).
 */
export const pollNext = (state: PollState, event: PollEvent, input: PollInput): PollStep => {
  switch (event) {
    case 'start':
      return arm({ ...state, lastFetchAt: input.now }, input);
    case 'stop':
      return { state: { ...state, stopped: true, waiting: false }, fetch: false, timer: 'clear' };
    case 'timer':
      return fetchNow({ ...state, waiting: false }, input);
    case 'settled':
      return arm({ ...state, inFlight: false }, input);
    case 'visibility':
      if (!input.visible) return idle(state);
      if (input.now - state.lastFetchAt >= VISIBLE_MIN_GAP_MS) return fetchNow(state, input);
      return state.waiting ? { state, fetch: false, timer: 'keep' } : arm(state, input);
  }
};

/** Everything the shell needs from the outside world. */
export type PollEnv = {
  now: () => number;
  isVisible: () => boolean;
  random: () => number;
  setTimer: (run: () => void, ms: number) => number;
  clearTimer: (handle: number) => void;
};

export type Poll = {
  /** Begin waiting for the first refresh. The state on screen counts as just fetched. */
  start: () => void;
  /** End the schedule for good: no timer, no later refresh, whatever is still in flight. */
  stop: () => void;
  /** Call on every `visibilitychange` of the page. */
  visibilityChanged: () => void;
};

/**
 * Runs `refresh` on the schedule of `pollNext`. `refresh` should handle its
 * own failures; if it rejects or throws, that counts as a refresh that
 * happened (so a struggling server is asked less often, never more).
 */
export const createPoll = (refresh: () => Promise<unknown>, env: PollEnv): Poll => {
  let state = initialPollState(env.now());
  let timer: number | null = null;

  const clear = (): void => {
    if (timer === null) return;
    env.clearTimer(timer);
    timer = null;
  };

  const dispatch = (event: PollEvent): void => {
    const next = pollNext(state, event, { now: env.now(), visible: env.isVisible() });
    state = next.state;
    if (next.timer !== 'keep') clear();
    if (next.timer === 'arm') {
      timer = env.setTimer(() => {
        timer = null;
        dispatch('timer');
      }, pollWaitMs(state.step, env.random));
    }
    if (next.fetch) {
      const settled = (): void => dispatch('settled');
      // A synchronous throw from `refresh` is a failed refresh, not a dead schedule.
      new Promise<unknown>((resolve) => resolve(refresh())).then(settled, settled);
    }
  };

  return {
    start: () => dispatch('start'),
    stop: () => dispatch('stop'),
    visibilityChanged: () => dispatch('visibility'),
  };
};
