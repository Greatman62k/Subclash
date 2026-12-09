import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  POLL_FIRST_MS,
  POLL_MAX_MS,
  VISIBLE_MIN_GAP_MS,
  createPoll,
  initialPollState,
  pollNext,
  pollWaitMs,
  type PollEnv,
  type PollEvent,
  type PollState,
} from './refresh-schedule.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

describe('the schedule is pinned', () => {
  it('starts at 15 s, tops out at 2 minutes, and gives a returning page a 30 s gap', () => {
    // Changing any of these changes what every open result costs the server:
    // do it on purpose. Nothing else holds these numbers, so the test is the record.
    assert.strictEqual(POLL_FIRST_MS, 15_000);
    assert.strictEqual(POLL_MAX_MS, 120_000);
    assert.strictEqual(VISIBLE_MIN_GAP_MS, 30_000);
  });
});

// A wait is a timer length, so these compare to the millisecond: the spread is
// a float product and can land a few trillionths either side (18000.000000000004).
const ms = (step: number, random: number): number => Math.round(pollWaitMs(step, () => random));

describe('pollWaitMs', () => {
  it('doubles from 15 s to the 2 minute ceiling and stays there', () => {
    // random = 0.5 is the middle of the spread, so the wait is the plain base.
    const waits = [0, 1, 2, 3, 4, 5, 6].map((step) => ms(step, 0.5));
    assert.deepStrictEqual(waits, [15_000, 30_000, 60_000, 120_000, 120_000, 120_000, 120_000]);
  });

  it('spreads each wait by 20% either way', () => {
    for (const [step, base] of [[0, 15_000], [1, 30_000], [2, 60_000], [3, 120_000], [9, 120_000]] as const) {
      assert.strictEqual(ms(step, 0), base * 0.8, `step ${step} low`);
      assert.strictEqual(ms(step, 1), base * 1.2, `step ${step} high`);
    }
  });

  it('is never faster than 12 s and never slower than 144 s, however many refreshes have run', () => {
    for (const step of [0, 1, 2, 3, 10, 100, 10_000]) {
      for (const random of [0, 0.25, 0.5, 0.75, 1]) {
        const wait = ms(step, random);
        assert.ok(wait >= 12_000 && wait <= 144_000, `step ${step}, random ${random}: ${wait}`);
      }
    }
  });
});

/**
 * A fake world for the schedule: a clock that only moves when the test says,
 * timers that fire in order as it does, a page that can be hidden and shown,
 * and a `refresh` whose calls are recorded and settled by the test.
 */
const makeWorld = (options: { visible?: boolean; random?: number } = {}) => {
  let now = 0;
  let visible = options.visible ?? true;
  let nextHandle = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const started: number[] = [];
  const pending: Array<{ resolve: () => void; reject: () => void }> = [];
  let autoSettle: 'resolve' | 'reject' | 'throw' | 'hold' = 'resolve';

  const env: PollEnv = {
    now: () => now,
    isVisible: () => visible,
    random: () => options.random ?? 0.5,
    setTimer: (run, ms) => {
      const handle = nextHandle++;
      timers.set(handle, { at: now + ms, run });
      return handle;
    },
    clearTimer: (handle) => {
      timers.delete(handle);
    },
  };

  const refresh = (): Promise<void> => {
    started.push(now);
    if (autoSettle === 'throw') throw new Error('refresh blew up before returning a promise');
    return new Promise<void>((resolve, reject) => {
      if (autoSettle === 'resolve') resolve();
      else if (autoSettle === 'reject') reject(new Error('server down'));
      else pending.push({ resolve, reject: () => reject(new Error('server down')) });
    });
  };

  // Every promise reaction queued so far runs before a setImmediate callback does.
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  /** Moves the clock forward, firing timers in order (including ones that firing arms). */
  const elapse = async (ms: number): Promise<void> => {
    const target = now + ms;
    for (;;) {
      await flush();
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      now = due[1].at;
      timers.delete(due[0]);
      due[1].run();
    }
    now = target;
    await flush();
  };

  return {
    env,
    refresh,
    started,
    pending,
    flush,
    elapse,
    setVisible: (value: boolean) => { visible = value; },
    setAutoSettle: (mode: typeof autoSettle) => { autoSettle = mode; },
    /** When each wait that is still pending is due. */
    dueTimes: () => [...timers.values()].map((timer) => timer.at).sort((a, b) => a - b),
    clock: () => now,
  };
};

describe('createPoll: the waits', () => {
  it('refreshes after 15 s, then waits 30 s, 60 s and 120 s, and keeps asking every 2 minutes', async () => {
    const world = makeWorld();
    createPoll(world.refresh, world.env).start();

    await world.elapse(15 * SECOND - 1);
    assert.deepStrictEqual(world.started, []);

    await world.elapse(1 + 30 * SECOND + 60 * SECOND + 120 * SECOND + 120 * SECOND);
    assert.deepStrictEqual(world.started, [15, 45, 105, 225, 345].map((s) => s * SECOND));
  });

  it('asks 7 times in 10 minutes and 32 times in an hour (the 15 s poll asked 40 and 240 times)', async () => {
    const tenMinutes = makeWorld();
    createPoll(tenMinutes.refresh, tenMinutes.env).start();
    await tenMinutes.elapse(10 * MINUTE);
    assert.strictEqual(tenMinutes.started.length, 7);

    const oneHour = makeWorld();
    createPoll(oneHour.refresh, oneHour.env).start();
    await oneHour.elapse(HOUR);
    assert.strictEqual(oneHour.started.length, 32);
  });

  it('starts the next wait when a refresh ends, not when it began', async () => {
    const world = makeWorld();
    world.setAutoSettle('hold');
    createPoll(world.refresh, world.env).start();

    await world.elapse(15 * SECOND);
    assert.strictEqual(world.started.length, 1);

    // The refresh is slow: 50 s later it is still in flight and nothing else has started.
    await world.elapse(50 * SECOND);
    assert.strictEqual(world.started.length, 1);
    assert.deepStrictEqual(world.dueTimes(), []);

    world.pending[0]?.resolve();
    await world.flush();
    // Step 1: 30 s from now (t = 65 s), not 30 s from when the refresh began.
    assert.deepStrictEqual(world.dueTimes(), [95 * SECOND]);
  });

  it('counts a failed refresh as a refresh, so a struggling server is asked less often', async () => {
    const world = makeWorld();
    world.setAutoSettle('reject');
    createPoll(world.refresh, world.env).start();

    await world.elapse(15 * SECOND + 30 * SECOND + 60 * SECOND);
    assert.deepStrictEqual(world.started, [15, 45, 105].map((s) => s * SECOND));
  });

  it('survives a refresh that throws before it returns a promise', async () => {
    const world = makeWorld();
    world.setAutoSettle('throw');
    createPoll(world.refresh, world.env).start();

    await world.elapse(15 * SECOND + 30 * SECOND);
    assert.deepStrictEqual(world.started, [15, 45].map((s) => s * SECOND));
  });
});

describe('createPoll: the page is hidden and shown', () => {
  it('drops the pending wait while hidden, so nothing runs and nothing wakes up', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    assert.strictEqual(world.dueTimes().length, 1);

    world.setVisible(false);
    poll.visibilityChanged();
    assert.deepStrictEqual(world.dueTimes(), []);

    await world.elapse(10 * MINUTE);
    assert.deepStrictEqual(world.started, []);
  });

  it('refreshes at once on return after a long absence, and carries on from where the waits were', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(5 * SECOND);
    world.setVisible(false);
    poll.visibilityChanged();

    await world.elapse(5 * MINUTE);
    world.setVisible(true);
    poll.visibilityChanged();
    await world.flush();
    // 5 s + 5 minutes: the one refresh on return.
    assert.deepStrictEqual(world.started, [305 * SECOND]);

    // That refresh was the first, so the next wait is the second step: 30 s.
    assert.deepStrictEqual(world.dueTimes(), [335 * SECOND]);
  });

  it('does not refresh on return inside the minimum gap, and waits again instead', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND); // first refresh at 15 s, next wait 30 s

    await world.elapse(5 * SECOND);
    world.setVisible(false);
    poll.visibilityChanged();
    await world.elapse(5 * SECOND);
    world.setVisible(true);
    poll.visibilityChanged();
    await world.flush();

    // 10 s since the last refresh started, which is under the 30 s gap.
    assert.deepStrictEqual(world.started, [15 * SECOND]);
    // Back at t = 25 s with step 1 to go: a fresh 30 s wait.
    assert.deepStrictEqual(world.dueTimes(), [55 * SECOND]);

    await world.elapse(30 * SECOND);
    assert.deepStrictEqual(world.started, [15 * SECOND, 55 * SECOND]);
  });

  it('refreshes on return at exactly the minimum gap and not a millisecond before', async () => {
    const early = makeWorld();
    const earlyPoll = createPoll(early.refresh, early.env);
    earlyPoll.start();
    await early.elapse(15 * SECOND);
    early.setVisible(false);
    earlyPoll.visibilityChanged();
    await early.elapse(VISIBLE_MIN_GAP_MS - 1);
    early.setVisible(true);
    earlyPoll.visibilityChanged();
    await early.flush();
    assert.strictEqual(early.started.length, 1);

    const exact = makeWorld();
    const exactPoll = createPoll(exact.refresh, exact.env);
    exactPoll.start();
    await exact.elapse(15 * SECOND);
    exact.setVisible(false);
    exactPoll.visibilityChanged();
    await exact.elapse(VISIBLE_MIN_GAP_MS);
    exact.setVisible(true);
    exactPoll.visibilityChanged();
    await exact.flush();
    assert.strictEqual(exact.started.length, 2);
  });

  it('is not made to refresh more often by flipping between tabs', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    // A second hidden, a second shown, for 100 seconds: 50 "visible" events.
    // A refresh on every one of them is what the page did before.
    for (let i = 0; i < 50; i++) {
      world.setVisible(false);
      poll.visibilityChanged();
      await world.elapse(SECOND);
      world.setVisible(true);
      poll.visibilityChanged();
      await world.elapse(SECOND);
    }
    // The page is only ever shown at odd seconds, so the first return that is 30 s
    // after the last refresh is at 31 s, then 61 s, then 91 s.
    assert.deepStrictEqual(world.started, [31, 61, 91].map((s) => s * SECOND));
    for (let i = 1; i < world.started.length; i++) {
      assert.ok((world.started[i] ?? 0) - (world.started[i - 1] ?? 0) >= VISIBLE_MIN_GAP_MS);
    }
  });

  it('replaces the pending wait when a return refreshes, so the old wait cannot fire a second fetch', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND + 30 * SECOND + 60 * SECOND); // three refreshes, now waiting 120 s
    assert.strictEqual(world.started.length, 3);
    assert.deepStrictEqual(world.dueTimes(), [225 * SECOND]);

    // 40 s into that wait the page reports "visible" again (a repeated event).
    await world.elapse(40 * SECOND);
    poll.visibilityChanged();
    await world.flush();
    assert.strictEqual(world.started.length, 4);
    // Exactly one wait is pending, a fresh one: not the old 225 s one as well.
    assert.deepStrictEqual(world.dueTimes(), [145 * SECOND + 120 * SECOND]);

    await world.elapse(200 * SECOND);
    assert.deepStrictEqual(world.started, [15, 45, 105, 145, 265].map((s) => s * SECOND));
  });

  it('drops the pending wait the moment a return starts a refresh, not when that refresh ends', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND + 30 * SECOND + 60 * SECOND);
    assert.deepStrictEqual(world.dueTimes(), [225 * SECOND]);

    world.setAutoSettle('hold');
    await world.elapse(40 * SECOND);
    poll.visibilityChanged();
    await world.flush();
    assert.strictEqual(world.started.length, 4);
    // In flight: the old 225 s wait is gone and no new one exists yet.
    assert.deepStrictEqual(world.dueTimes(), []);
    // Even if the refresh outlasts the old wait, nothing else starts.
    await world.elapse(2 * MINUTE);
    assert.strictEqual(world.started.length, 4);

    world.pending[0]?.resolve();
    await world.flush();
    assert.deepStrictEqual(world.dueTimes(), [world.clock() + 120 * SECOND]);
  });

  it('leaves a pending wait alone when a repeated "visible" arrives inside the gap', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND);
    const before = world.dueTimes();

    await world.elapse(10 * SECOND);
    poll.visibilityChanged();
    poll.visibilityChanged();
    assert.deepStrictEqual(world.dueTimes(), before);
    assert.strictEqual(world.started.length, 1);
  });

  it('does not start a second refresh when the page returns while one is still in flight', async () => {
    const world = makeWorld();
    world.setAutoSettle('hold');
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND);
    assert.strictEqual(world.started.length, 1);

    world.setVisible(false);
    poll.visibilityChanged();
    await world.elapse(2 * MINUTE);
    world.setVisible(true);
    poll.visibilityChanged();
    await world.flush();
    assert.strictEqual(world.started.length, 1);
    assert.deepStrictEqual(world.dueTimes(), []);

    // When it ends, the page is visible, so the next wait is armed (step 1: 30 s).
    world.pending[0]?.resolve();
    await world.flush();
    assert.deepStrictEqual(world.dueTimes(), [world.clock() + 30 * SECOND]);
  });

  it('does not arm a wait for a return inside the gap while a refresh is in flight', async () => {
    const world = makeWorld();
    world.setAutoSettle('hold');
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND);
    assert.strictEqual(world.started.length, 1);

    world.setVisible(false);
    poll.visibilityChanged();
    await world.elapse(5 * SECOND);
    world.setVisible(true);
    poll.visibilityChanged();
    await world.flush();
    // 5 s since the refresh started: inside the gap, and still in flight.
    assert.strictEqual(world.started.length, 1);
    assert.deepStrictEqual(world.dueTimes(), []);
  });

  it('does not arm a wait when a refresh ends while the page is hidden', async () => {
    const world = makeWorld();
    world.setAutoSettle('hold');
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND);

    world.setVisible(false);
    poll.visibilityChanged();
    world.pending[0]?.resolve();
    await world.flush();
    assert.deepStrictEqual(world.dueTimes(), []);
  });

  it('does not fetch when a wait fires just before the page\'s "hidden" event arrives', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    // The page is hidden, but the event has not been delivered yet, so the wait is still pending.
    world.setVisible(false);
    await world.elapse(15 * SECOND);
    assert.deepStrictEqual(world.started, []);
    assert.deepStrictEqual(world.dueTimes(), []);

    // The event arrives late, then the page comes back: 15 s since the state was loaded, so wait.
    poll.visibilityChanged();
    world.setVisible(true);
    poll.visibilityChanged();
    await world.flush();
    assert.deepStrictEqual(world.started, []);
    assert.deepStrictEqual(world.dueTimes(), [30 * SECOND]);
  });

  it('can start while hidden: no wait, then the first return decides', async () => {
    const soon = makeWorld({ visible: false });
    const soonPoll = createPoll(soon.refresh, soon.env);
    soonPoll.start();
    assert.deepStrictEqual(soon.dueTimes(), []);
    await soon.elapse(10 * SECOND);
    soon.setVisible(true);
    soonPoll.visibilityChanged();
    await soon.flush();
    // Only 10 s since the state was loaded: wait, do not refresh.
    assert.strictEqual(soon.started.length, 0);
    assert.deepStrictEqual(soon.dueTimes(), [25 * SECOND]);

    const late = makeWorld({ visible: false });
    const latePoll = createPoll(late.refresh, late.env);
    latePoll.start();
    await late.elapse(10 * MINUTE);
    late.setVisible(true);
    latePoll.visibilityChanged();
    await late.flush();
    assert.deepStrictEqual(late.started, [10 * MINUTE]);
  });
});

describe('createPoll: stopping', () => {
  it('clears the wait, ignores the page from then on, and a refresh that ends later arms nothing', async () => {
    const world = makeWorld();
    world.setAutoSettle('hold');
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    await world.elapse(15 * SECOND);
    assert.strictEqual(world.started.length, 1);

    poll.stop();
    world.pending[0]?.resolve();
    await world.flush();
    assert.deepStrictEqual(world.dueTimes(), []);

    // Long enough that the gap has passed: a return after a stop must still not fetch.
    await world.elapse(MINUTE);
    world.setVisible(false);
    poll.visibilityChanged();
    world.setVisible(true);
    poll.visibilityChanged();
    await world.elapse(HOUR);
    assert.strictEqual(world.started.length, 1);
    assert.deepStrictEqual(world.dueTimes(), []);
  });

  it('stopped before the first wait ends: nothing is ever fetched', async () => {
    const world = makeWorld();
    const poll = createPoll(world.refresh, world.env);
    poll.start();
    poll.stop();
    assert.deepStrictEqual(world.dueTimes(), []);
    await world.elapse(HOUR);
    assert.deepStrictEqual(world.started, []);
  });
});

// ---------------------------------------------------------------------------
// The pure core, with no clock and no timers at all.
// ---------------------------------------------------------------------------

const state = (overrides: Partial<PollState> = {}): PollState => ({ ...initialPollState(0), ...overrides });

describe('pollNext, one event at a time', () => {
  const at = (now: number, visible = true) => ({ now, visible });

  it('start: arms a wait and counts the screen as just fetched', () => {
    const out = pollNext(state({ lastFetchAt: 0 }), 'start', at(5_000));
    assert.deepStrictEqual(out, {
      state: state({ lastFetchAt: 5_000, waiting: true }),
      fetch: false,
      timer: 'arm',
    });
  });

  it('start on a hidden page arms nothing', () => {
    const out = pollNext(state(), 'start', at(0, false));
    assert.deepStrictEqual(out, { state: state(), fetch: false, timer: 'clear' });
  });

  it('timer: starts a refresh, counts it, clears the wait and arms nothing until it settles', () => {
    const out = pollNext(state({ waiting: true, step: 2 }), 'timer', at(77_000));
    assert.deepStrictEqual(out, {
      state: state({ step: 3, lastFetchAt: 77_000, inFlight: true, waiting: false }),
      fetch: true,
      timer: 'clear',
    });
  });

  it('timer on a page that was hidden meanwhile does not fetch', () => {
    const out = pollNext(state({ waiting: true }), 'timer', at(1, false));
    assert.deepStrictEqual(out, { state: state(), fetch: false, timer: 'clear' });
  });

  it('settled: arms the next wait from the new step', () => {
    const out = pollNext(state({ inFlight: true, step: 1 }), 'settled', at(9));
    assert.deepStrictEqual(out, { state: state({ step: 1, waiting: true }), fetch: false, timer: 'arm' });
  });

  it('settled after stop or on a hidden page arms nothing', () => {
    assert.strictEqual(pollNext(state({ inFlight: true, stopped: true }), 'settled', at(9)).timer, 'clear');
    assert.strictEqual(pollNext(state({ inFlight: true }), 'settled', at(9, false)).timer, 'clear');
  });

  it('stop: ends the schedule for good', () => {
    const out = pollNext(state({ waiting: true, inFlight: true }), 'stop', at(1));
    assert.deepStrictEqual(out, {
      state: state({ stopped: true, inFlight: true, waiting: false }),
      fetch: false,
      timer: 'clear',
    });
    // Nothing brings it back.
    for (const event of ['start', 'timer', 'settled', 'visibility'] as const) {
      assert.strictEqual(pollNext(out.state, event, at(10 * HOUR)).fetch, false, event);
    }
  });

  it('visibility, hidden: drops the wait and keeps the count and the gap', () => {
    const out = pollNext(state({ waiting: true, step: 4, lastFetchAt: 123 }), 'visibility', at(500, false));
    assert.deepStrictEqual(out, { state: state({ step: 4, lastFetchAt: 123 }), fetch: false, timer: 'clear' });
  });

  it('visibility, shown with the gap exactly reached: refreshes at once', () => {
    const out = pollNext(state({ lastFetchAt: 1_000, step: 1 }), 'visibility', at(1_000 + VISIBLE_MIN_GAP_MS));
    assert.strictEqual(out.fetch, true);
    assert.strictEqual(out.state.step, 2);
    assert.strictEqual(out.state.lastFetchAt, 1_000 + VISIBLE_MIN_GAP_MS);
    assert.strictEqual(out.timer, 'clear');
  });

  it('visibility, shown one millisecond short: waits again without refreshing', () => {
    const out = pollNext(state({ lastFetchAt: 1_000 }), 'visibility', at(1_000 + VISIBLE_MIN_GAP_MS - 1));
    assert.deepStrictEqual(out, { state: state({ lastFetchAt: 1_000, waiting: true }), fetch: false, timer: 'arm' });
  });

  it('visibility, shown again while a wait is running: keeps that wait', () => {
    const waiting = state({ lastFetchAt: 1_000, waiting: true });
    const out = pollNext(waiting, 'visibility', at(2_000));
    assert.deepStrictEqual(out, { state: waiting, fetch: false, timer: 'keep' });
  });

  it('visibility, shown with a refresh in flight: no second refresh, no wait', () => {
    const out = pollNext(state({ inFlight: true, lastFetchAt: 0 }), 'visibility', at(10 * HOUR));
    assert.strictEqual(out.fetch, false);
    assert.strictEqual(out.timer, 'clear');
  });

  it('never changes the state it was given', () => {
    const before = state({ waiting: true, step: 2, lastFetchAt: 5 });
    const frozen = Object.freeze({ ...before });
    for (const event of ['start', 'stop', 'timer', 'settled', 'visibility'] as const) {
      pollNext(frozen, event, at(1_000_000));
      pollNext(frozen, event, at(1_000_000, false));
    }
    assert.deepStrictEqual(frozen, before);
  });
});

describe('pollNext, over thousands of random event walks', () => {
  // A seeded generator, so a failure names a walk that can be replayed.
  const lcg = (seed: number) => () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const EVENTS: PollEvent[] = ['start', 'stop', 'timer', 'settled', 'visibility', 'visibility', 'timer', 'settled'];

  it('holds its rules whatever order things happen in', () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const random = lcg(seed);
      let current = initialPollState(0);
      let now = 0;
      let visible = random() < 0.5;
      const where = (i: number, event: string) => `seed ${seed}, step ${i}, ${event}`;
      for (let i = 0; i < 60; i++) {
        const event = EVENTS[Math.floor(random() * EVENTS.length)] ?? 'visibility';
        now += Math.floor(random() * 90_000);
        if (event === 'visibility') visible = random() < 0.5;
        const out = pollNext(current, event, { now, visible });
        const label = where(i, event);

        if (out.fetch) {
          assert.ok(visible, `${label}: fetched on a hidden page`);
          assert.ok(!current.inFlight, `${label}: a second refresh while one was in flight`);
          assert.ok(!current.stopped, `${label}: fetched after stop`);
          assert.strictEqual(out.state.step, current.step + 1, `${label}: step`);
          assert.strictEqual(out.state.lastFetchAt, now, `${label}: lastFetchAt`);
          assert.ok(out.state.inFlight, `${label}: in flight`);
          assert.strictEqual(out.timer, 'clear', `${label}: a wait running during a refresh`);
        } else {
          assert.strictEqual(out.state.step, current.step, `${label}: step moved without a fetch`);
        }
        if (out.timer === 'arm') {
          assert.ok(visible && !out.state.inFlight && !out.state.stopped, `${label}: armed when it must not`);
        }
        // A wait exists only while it could fire a refresh.
        if (out.state.waiting) {
          assert.ok(visible && !out.state.inFlight && !out.state.stopped, `${label}: waiting when it cannot fetch`);
        }
        // "Waiting" and what the shell is told agree.
        if (out.timer === 'arm') assert.ok(out.state.waiting, `${label}: armed but not waiting`);
        if (out.timer === 'clear') assert.ok(!out.state.waiting, `${label}: cleared but still waiting`);
        // Stop is final.
        if (current.stopped) assert.ok(out.state.stopped, `${label}: stop undone`);
        // Only a started refresh sets in flight, only `settled` clears it.
        if (out.state.inFlight && !current.inFlight) assert.ok(out.fetch, `${label}: in flight with no fetch`);
        if (!out.state.inFlight && current.inFlight) assert.strictEqual(event, 'settled', `${label}: cleared early`);
        current = out.state;
      }
    }
  });
});
