import { useCallback, useEffect, useState } from 'react';
import type { GameState, Pick } from '../../shared/game';
import { BATTLES_PER_DAY } from '../../shared/game';
import {
  fetchLiveState,
  fetchState,
  fetchTakes,
  isClosedError,
  isLoggedOutError,
  play,
} from '../api';
import { errorMessage } from '../format';
import { reportBattleLocked, reportReady, reportResult } from '../journey';
import { createPoll, type PollEnv } from '../refresh-schedule';
import { clearDraft, readDraft, writeDraft } from './draft';

/** The page's clock, timers and visibility, for the refresh schedule in `refresh-schedule.ts`. */
const browserPollEnv: PollEnv = {
  now: () => Date.now(),
  isVisible: () => document.visibilityState === 'visible',
  // Looked up at each draw, not captured at load, so a test can supply the dice.
  random: () => Math.random(),
  setTimer: (run, ms) => window.setTimeout(run, ms),
  clearTimer: (handle) => window.clearTimeout(handle),
};

export type PlayError = { message: string; loggedOut: boolean };

/**
 * All of the game's client state and its side effects: loading the edition,
 * the local draft of answers, submitting a play, and refreshing a finished
 * result while the edition is still open.
 */
export const useGame = () => {
  const [state, setState] = useState<GameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [busy, setBusy] = useState(false);
  const [playError, setPlayError] = useState<PlayError | null>(null);
  // True right after the player locks in, so the reveal plays once.
  const [revealing, setRevealing] = useState(false);
  const updateState = useCallback((fresh: GameState) => setState((current) =>
    current && current.postId === fresh.postId
      ? { ...fresh, takes: fresh.takes.length > 0 ? fresh.takes : current.takes }
      : fresh
  ), []);

  useEffect(() => {
    fetchState()
      .then(setState)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  // Journeys: the game view is loaded (once), and the result screen is showing.
  // Neither fires for a play that is still being answered.
  const loaded = state !== null;
  useEffect(() => {
    if (loaded) reportReady();
  }, [loaded]);

  const shownResult = state?.mine && !revealing ? state.mine : null;
  useEffect(() => {
    if (shownResult) reportResult(shownResult);
  }, [shownResult]);

  const currentPostId = state?.postId;
  const hasPlayed = Boolean(state?.mine);
  const hasTakes = (state?.takes.length ?? 0) > 0;
  const editionClosed = Boolean(state?.closed);
  const hasChartVote = Boolean(state?.chart && state.chart.mine !== null);

  useEffect(() => {
    if (!currentPostId || !hasPlayed || hasTakes) return;
    let active = true;
    fetchTakes().then((takes) => {
      if (active) setState((current) => current && current.postId === currentPostId
        ? { ...current, takes } : current);
    }).catch(() => { /* Social content is optional; the core result remains available. */ });
    return () => { active = false; };
  }, [currentPostId, hasPlayed, hasTakes]);

  // Load (or reset) the local draft when the post or its play state changes.
  // This adjusts state during render instead of inside an effect, so the picks
  // are correct on the same paint and no cascading re-render is triggered.
  const draftScope = currentPostId && !hasPlayed && !editionClosed ? currentPostId : null;
  const [loadedDraftScope, setLoadedDraftScope] = useState<string | null>(null);
  if (loadedDraftScope !== draftScope) {
    setLoadedDraftScope(draftScope);
    setPicks(draftScope ? readDraft(draftScope) : []);
  }

  useEffect(() => {
    if (currentPostId && (hasPlayed || editionClosed)) clearDraft(currentPostId);
  }, [currentPostId, hasPlayed, editionClosed]);

  useEffect(() => {
    // Only refresh a completed, still-open result: provisional crowd scoring can
    // evolve until close, but a player answering the questions needs no polling.
    if (!currentPostId || !hasPlayed || editionClosed || revealing) return;
    let active = true;
    // When to ask, and when not to (waits that grow, nothing while hidden, a
    // minimum gap on return, one request at a time) is `refresh-schedule.ts`.
    // `fetchLiveState` also shares an in-flight compact request among simultaneous callers.
    const poll = createPoll(async () => {
      try {
        const fresh = await fetchLiveState(hasChartVote);
        if (!active || fresh.postId !== currentPostId) return;
        if (fresh.closed) {
          // The compact reply intentionally omits the archived outcome, beat,
          // and other final-state details. Fetch the full state exactly once
          // when the edition closes; a failed full read leaves polling active
          // so the next compact refresh can retry the hand-off.
          const complete = await fetchState();
          if (active && complete.postId === currentPostId) updateState(complete);
          return;
        }
        setState((current) => {
          if (!current || current.postId !== currentPostId) return current;
          const chart = current.chart && current.chart.mine !== null && fresh.chartCounts
            ? {
                ...current.chart,
                counts: fresh.chartCounts,
                voters: fresh.chartCounts.reduce((sum, count) => sum + count, 0),
              }
            : current.chart;
          return {
            ...current,
            players: fresh.players,
            mine: fresh.mine
              ? {
                  ...fresh.mine,
                  battles: fresh.mine.battles.map((battle, index) => {
                    const author =
                      battle.author ?? current.mine?.battles[index]?.author;
                    return author === undefined ? battle : { ...battle, author };
                  }),
                }
              : current.mine,
            chart,
          };
        });
      } catch {
        // Keep the last good state during a transient outage.
      }
    }, browserPollEnv);
    poll.start();
    document.addEventListener('visibilitychange', poll.visibilityChanged);
    return () => {
      active = false;
      poll.stop();
      document.removeEventListener('visibilitychange', poll.visibilityChanged);
    };
  }, [currentPostId, hasPlayed, editionClosed, hasChartVote, revealing, updateState]);

  const retry = () => {
    setError(null);
    fetchState()
      .then(setState)
      .catch((e: unknown) => setError(errorMessage(e)));
  };

  const submit = (finalPicks: Pick[]) => {
    setBusy(true);
    setPlayError(null);
    play({ picks: finalPicks })
      .then((fresh) => {
        clearDraft(fresh.postId);
        setPicks([]);
        setState(fresh);
        setRevealing(true);
      })
      .catch((e: unknown) => {
        // Keep all three answers: the request may have failed after the server
        // committed the play, and the exact payload is safe to retry idempotently.
        setPicks(finalPicks);
        if (state) writeDraft(state.postId, finalPicks);
        setPlayError({ message: errorMessage(e), loggedOut: isLoggedOutError(e) });
        // The day rolled over mid-game: reload so the closed screen replaces a
        // retry button that could never succeed.
        if (isClosedError(e)) {
          fetchState()
            .then(setState)
            .catch(() => undefined);
        }
      })
      .finally(() => setBusy(false));
  };

  const lock = (pick: Pick) => {
    const next = [...picks, pick];
    setPicks(next);
    if (state) writeDraft(state.postId, next);
    reportBattleLocked(next.length);
    if (next.length < BATTLES_PER_DAY) return;
    submit(next);
  };

  return {
    state,
    error,
    picks,
    busy,
    playError,
    revealing,
    setRevealing,
    updateState,
    retry,
    submit,
    lock,
  };
};
