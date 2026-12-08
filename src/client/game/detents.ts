// The crowd slider's notches. Pure, so the rule can be tested without a screen.

/** A notch every this many points along the slider. */
export const DETENT_STEP = 10;

/** The slider's dead centre, which gets a firmer tick. */
export const DETENT_CENTER = 50;

/** The kind of notch the thumb reached. */
export type Detent = 'center' | 'step';

/**
 * Which notch, if any, the thumb arrives at or passes moving from `from` to `to`.
 * Leaving a notch is silent and arriving on it ticks, so a drag back and forth
 * over one notch ticks once each way. A fast drag that jumps several notches
 * ticks once, and the centre wins when it is among them.
 */
export const detentBetween = (from: number, to: number): Detent | null => {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) {
    return null;
  }
  const up = to > from;
  const low = up ? from + 1 : to;
  const high = up ? to : from - 1;
  let found: Detent | null = null;
  for (let at = Math.ceil(low / DETENT_STEP) * DETENT_STEP; at <= high; at += DETENT_STEP) {
    if (at === DETENT_CENTER) {
      return 'center';
    }
    found = 'step';
  }
  return found;
};

/** Where the Bullseye band sits for a guess: the guess plus or minus `reach`, kept on the slider. */
export const bullseyeBand = (guess: number, reach: number): { low: number; high: number } => ({
  low: Math.max(0, guess - reach),
  high: Math.min(100, guess + reach),
});
