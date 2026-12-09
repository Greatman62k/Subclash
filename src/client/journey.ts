/**
 * Devvit Journeys reporting. Every call is fire-and-forget: Reddit drops events
 * until the app is approved (and during playtest), so failures are normal and
 * must never reach the player. Events are sent only after a committed tap.
 *
 *   App.Ready         the game view has loaded and is interactive
 *   Journey.Start     the first battle is locked in (never on a plain view)
 *   Journey.Progress  each locked battle: 0.25, 0.5, 0.75
 *   Journey.End       the result screen is shown (complete, with win and score)
 *   Journey.Progress  the quick guide's outcome (`tutorial_shown`, then
 *                     `tutorial_skipped` or `tutorial_completed`), sent with the
 *                     first lock, because that is when the journey starts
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
  JOURNEY_ACTION_TUTORIAL,
  tutorialDetails,
  type TutorialEvent,
} from '../shared/journey';

/** The pieces of the analytics client this module uses, so a test can stand in for it. */
export type JourneyClient = Pick<typeof telemetry, 'appReady' | 'startJourney' | 'progress' | 'endJourney'>;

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

export const createJourneyReporter = (client: () => JourneyClient) => {
  let readySent = false;
  let highestLocked = 0;
  // True until a battle is locked in during this page load. A returning player
  // who only opens an already-played post never started a journey, so the
  // result screen must not end one (Reddit forbids reporting plain views).
  let ended = true;

  // The quick guide's outcomes. Each is reported once per page load. The guide
  // runs before any battle is locked, and a journey only starts at the first
  // lock (a plain view is never reported), so its events wait here until then.
  // A player who leaves during the guide starts no journey, which is itself the
  // signal: App.Ready without a Journey.Start.
  const tutorialReported = new Set<TutorialEvent>();
  const tutorialWaiting: TutorialEvent[] = [];

  const sendTutorial = (event: TutorialEvent, locked: number) =>
    client().progress({
      progress: battleProgress(locked),
      action: JOURNEY_ACTION_TUTORIAL,
      actionDetails: tutorialDetails(event),
    });

  return {
    /** The game view finished loading. Sent once per page load. */
    reportReady: (): void => {
      if (readySent) return;
      readySent = true;
      quietly(() => client().appReady());
    },

    /** The quick guide was shown, skipped or finished. Sent with the first lock if the journey has not started yet. */
    reportTutorial: (event: TutorialEvent): void => {
      if (tutorialReported.has(event)) return;
      tutorialReported.add(event);
      if (highestLocked === 0) {
        tutorialWaiting.push(event);
        return;
      }
      const locked = highestLocked;
      quietly(() => sendTutorial(event, locked));
    },

    /** A battle was locked in; `locked` is how many are now locked (1 to 3). */
    reportBattleLocked: (locked: number): void => {
      if (locked <= highestLocked) return;
      // The first lock of this page load starts the journey (also true when a
      // player resumes a saved draft at battle 2). Later locks only add progress,
      // so a second Start can never be sent.
      const first = highestLocked === 0;
      highestLocked = locked;
      ended = false;
      // Whatever the guide reported before the journey existed goes out right after it starts.
      const waiting = first ? tutorialWaiting.splice(0) : [];
      quietly(async () => {
        if (first) await client().startJourney();
        await client().progress({
          progress: battleProgress(locked),
          action: JOURNEY_ACTION_BATTLE_LOCKED,
          actionDetails: battleDetails(locked),
        });
        for (const event of waiting) await sendTutorial(event, locked);
      });
    },

    /**
     * The result screen is showing. Ends the journey this page load started. A
     * returning player who did not lock in a battle this session has none, and
     * nothing is sent.
     */
    reportResult: (mine: MyResult): void => {
      if (ended) return;
      ended = true;
      highestLocked = 0;
      quietly(() => client().endJourney({ complete: true, game: journeyOutcome(mine.battles, mine.total) }));
    },
  };
};

const journey = createJourneyReporter(() => telemetry);

export const reportReady = journey.reportReady;
export const reportTutorial = journey.reportTutorial;
export const reportBattleLocked = journey.reportBattleLocked;
export const reportResult = journey.reportResult;
