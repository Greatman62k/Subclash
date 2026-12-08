import { EARLY_READ_PLAYERS } from './constants';
import type { StandingBeat } from './types';

/** Fewest finalized players before a "you beat X%" is worth showing: "you beat 100% of 2" says nothing. */
export const MIN_PLAYERS_FOR_BEAT = EARLY_READ_PLAYERS;

/**
 * How many other players a total beat, from the day's score counts (one count
 * per total, as written when the edition was finalized: totals only, no names).
 *
 * "Beat" means a strictly lower total, so ties are not beaten, and the player
 * is left out of their own comparison. Null when too few players finished the
 * day for the number to mean anything.
 */
export const beatFromCounts = (
  counts: Readonly<Record<string, number>>,
  total: number
): StandingBeat | null => {
  let players = 0;
  let lower = 0;
  for (const [score, raw] of Object.entries(counts)) {
    const count = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
    const value = Number(score);
    if (!Number.isFinite(value) || count === 0) {
      continue;
    }
    players += count;
    if (value < total) {
      lower += count;
    }
  }
  if (players < MIN_PLAYERS_FOR_BEAT) {
    return null;
  }
  // The player is one of the counted players, unless their total is missing from the counts.
  const others = Math.max(1, players - ((counts[String(total)] ?? 0) > 0 ? 1 : 0));
  return {
    percent: Math.max(0, Math.min(100, Math.round((100 * lower) / others))),
    players,
    top: lower >= others,
  };
};
