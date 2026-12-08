import type { Verdict } from '../../shared/game';

/**
 * Every mood the mascot has, in one list. The type below is built from it, and
 * mascot-wired.test.ts reads it to fail the build if a mood is added here (or
 * in the CSS) without a screen that shows it.
 */
export const MASCOT_MOODS = ['idle', 'think', 'happy', 'hype', 'smirk', 'sad', 'oops', 'sleep', 'run'] as const;

/**
 * How the mascot feels. One expression per game moment, so the character
 * reacts to the same things the player does (ui/arena.tsx maps the status
 * screens, the rest are chosen where they are shown):
 *
 * - `think`: the votes are being counted
 * - `hype`:  a Bullseye, or a day in gold
 * - `happy`: a great read that was not a Bullseye
 * - `smirk`: a good read (called it, read the room, dead heat)
 * - `sad`:   a miss
 * - `idle`:  nothing to react to; waiting on the player (picks saved, not yet revealed)
 * - `oops`:  something broke (the load error screens)
 * - `sleep`: the edition is closed
 * - `run`:   on its way: the loading screens
 */
export type MascotMood = (typeof MASCOT_MOODS)[number];

/** The reaction to one battle's verdict. A Bullseye is the only full celebration. */
export const moodForVerdict = (verdict: Pick<Verdict, 'label' | 'tone'>): MascotMood => {
  if (verdict.label === 'Bullseye') {
    return 'hype';
  }
  switch (verdict.tone) {
    case 'great':
      return 'happy';
    case 'good':
      return 'smirk';
    default:
      return 'sad';
  }
};

/** Share of the day's points at which the mascot goes all out, matching the gold medals. */
export const HYPE_SHARE = 0.8;

/** The reaction to the whole day: gold from 80%, a grin from half marks, a smirk from 30%. */
export const moodForDay = (total: number, max: number): MascotMood => {
  const share = max > 0 ? total / max : 0;
  if (share >= HYPE_SHARE) {
    return 'hype';
  }
  if (share >= 0.5) {
    return 'happy';
  }
  return share >= 0.3 ? 'smirk' : 'sad';
};
