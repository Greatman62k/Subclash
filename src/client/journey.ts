/**
 * Devvit Journeys reporting. Every call is fire-and-forget: Reddit drops events
 * until the app is approved (and during playtest), so failures are normal and
 * must never reach the player. Events are sent only after a committed tap.
 *
 *   App.Ready         the game view has loaded and is interactive
 *   Journey.Start     the first battle is locked in (never on a plain view)
 *   Journey.Progress  each locked battle: 0.25, 0.5, 0.75
 *   Journey.End       the result screen is shown (complete, with win and score)
 *
 * No personal data is sent. The journey id is an opaque id from Reddit, and
 * action names come from src/shared/journey.ts.
 */
import { telemetry } from '@devvit/analytics/client/reddit';
import type { MyResult } from '../shared/game';
import {
  battleDetails,
  battleProgress,
  journeyOutcome,
  JOURNEY_ACTION_BATTLE_LOCKED,
} from '../shared/journey';

let readySent = false;
let highestLocked = 0;
// True until a battle is locked in during this page load. A returning player
// who only opens an already-played post never started a journey, so the
// result screen must not end one (Reddit forbids reporting plain views).
let ended = true;

/**
 * Runs a report and swallows every way it can fail: a rejection, and a throw
 * before any promise exists (an analytics client that is missing or half
 * loaded). Taking a function is what makes the second one catchable; a promise
 * passed in has already been built, and its throw has already escaped.
 */
const quietly = (work: () => Promise<unknown>): void => {
  try {
    work().catch(() => undefined);
  } catch {
    // Reporting is optional; it must never stop the game.
  }
};

/** The game view finished loading. Sent once per page load. */
export const reportReady = (): void => {
  if (readySent) return;
  readySent = true;
  quietly(() => telemetry.appReady());
};

/** A battle was locked in; `locked` is how many are now locked (1 to 3). */
export const reportBattleLocked = (locked: number): void => {
  if (locked <= highestLocked) return;
  // The first lock of this page load starts the journey (also true when a
  // player resumes a saved draft at battle 2). Later locks only add progress,
  // so a second Start can never be sent.
  const first = highestLocked === 0;
  highestLocked = locked;
  ended = false;
  quietly(async () => {
    if (first) await telemetry.startJourney();
    await telemetry.progress({
      progress: battleProgress(locked),
      action: JOURNEY_ACTION_BATTLE_LOCKED,
      actionDetails: battleDetails(locked),
    });
  });
};

/**
 * The result screen is showing. Ends the journey this page load started. A
 * returning player who did not lock in a battle this session has none, and
 * nothing is sent.
 */
export const reportResult = (mine: MyResult): void => {
  if (ended) return;
  ended = true;
  highestLocked = 0;
  quietly(() => telemetry.endJourney({ complete: true, game: journeyOutcome(mine.battles, mine.total) }));
};
