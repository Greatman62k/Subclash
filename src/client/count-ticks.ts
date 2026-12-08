// The maths behind the rising tick that plays while a score counts up. Pure, so
// it can be tested without a browser or an audio context.

/** Most ticks one count-up makes, however big the number is. */
export const MAX_TICKS = 12;

/** The first tick's pitch (G4), and each later tick climbs a major scale from it. */
const BASE_HZ = 392;
const SCALE_STEPS = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19] as const;

/** How many ticks a count-up to `target` makes: one per point for small numbers, capped. */
export const ticksFor = (target: number): number =>
  Math.max(0, Math.min(MAX_TICKS, Math.floor(target)));

/**
 * Which tick the number on screen has reached, from 0 (none yet) to
 * `ticksFor(target)`. It follows the number, not the clock, so the ticks
 * bunch up and slow down with the eased count, like a counter running down.
 */
export const tickIndex = (value: number, target: number): number => {
  const ticks = ticksFor(target);
  if (ticks === 0 || value <= 0) {
    return 0;
  }
  return Math.min(ticks, Math.floor((value / target) * ticks));
};

/** The pitch of tick number `index` (1 is the first). Rises with every tick. */
export const tickFrequency = (index: number): number => {
  const i = Math.max(1, Math.min(SCALE_STEPS.length, Math.floor(index))) - 1;
  return BASE_HZ * Math.pow(2, (SCALE_STEPS[i] ?? 0) / 12);
};
