/**
 * Devvit Journeys: the values SubClash reports. Pure functions only, so they
 * can be unit tested and shared by the client (which sends the events) and the
 * server (which validates them before forwarding to Reddit).
 *
 * Privacy: Reddit forbids personal data in `action` and `actionDetails`. Both
 * are fixed strings built here, and the server rejects anything else, so a
 * username or free text can never reach the stream.
 */
import { BATTLES_PER_DAY, MAX_TOTAL_EVER } from './game';

/** The one progress action SubClash reports: a battle was locked in. */
export const JOURNEY_ACTION_BATTLE_LOCKED = 'battle_locked';

/**
 * The quick guide, reported as progress while the journey runs. Only these
 * three outcomes exist, and only as fixed strings (`tutorial_shown`, ...).
 */
export const JOURNEY_ACTION_TUTORIAL = 'tutorial';

export const TUTORIAL_EVENTS = ['shown', 'skipped', 'completed'] as const;
export type TutorialEvent = (typeof TUTORIAL_EVENTS)[number];

/** `tutorial_shown`, `tutorial_skipped`, `tutorial_completed`. */
export const tutorialDetails = (event: TutorialEvent): string => `tutorial_${event}`;

/** Matches exactly what `tutorialDetails` can produce. */
export const isTutorialDetails = (value: string): boolean =>
  TUTORIAL_EVENTS.some((event) => tutorialDetails(event) === value);

/**
 * Highest score a play can reach on any day: 300 before the Showdown, 400 from it on. The cap is
 * the most any edition can pay, so it never flattens a real score.
 */
export const MAX_JOURNEY_SCORE = MAX_TOTAL_EVER;

/**
 * Progress after `locked` battles. The last milestone (1.0) is left for the
 * result screen, which ends the journey, so three battles give 0.25, 0.5, 0.75.
 */
export const battleProgress = (locked: number): number => {
  const whole = Number.isFinite(locked) ? Math.floor(locked) : 0;
  return Math.min(Math.max(whole, 0), BATTLES_PER_DAY) / (BATTLES_PER_DAY + 1);
};

/** `battle_1`, `battle_2`, ... (the position of the battle, never any content). */
export const battleDetails = (locked: number): string => `battle_${Math.floor(locked)}`;

/** Matches exactly what `battleDetails` can produce for a real play. */
export const isBattleDetails = (value: string): boolean => {
  const match = /^battle_([1-9]\d?)$/.exec(value);
  return match !== null && Number(match[1]) <= BATTLES_PER_DAY;
};

/** What a finished play reports to Journeys: a win is calling most winners right. */
export const journeyOutcome = (
  battles: readonly { correct: boolean }[],
  total: number
): { win: boolean; score: number } => ({
  win: battles.filter((b) => b.correct).length * 2 > battles.length,
  score: Math.min(Math.max(Math.round(Number.isFinite(total) ? total : 0), 0), MAX_JOURNEY_SCORE),
});
