// SubClash: per-battle verdicts, personal bests and the streak.

import { EARLY_READ_PLAYERS, MIN_PLAYERS_FOR_RECAP } from './constants';
import { gameDayFor } from './days';
import type { BestKind, Bests, DayTitle, NearMiss, Side, StreakInfo, Verdict } from './types';

/** A read this close to the crowd's split counts as a bullseye. */
export const BULLSEYE_MISS = 5;

/** How many points past a bullseye still earns a "so close" (6 to 8 off). */
export const NEAR_BULLSEYE_WINDOW = 3;

/**
 * A crowd this near an even split (45 to 55) has no clear favourite, which is
 * the same band `isUpset` leaves alone: the winner was a toss-up.
 */
export const COIN_FLIP_BAND = 5;

/** Percentage points between the player's guess and the crowd's split. */
export const readMiss = (r: { guessA: number; scoreCrowdA?: number; crowdA: number }): number =>
  Math.round(Math.abs(r.guessA - (r.scoreCrowdA ?? r.crowdA)));

/**
 * One line of verdict for a battle, from the two things the player did: the
 * winner they called and how near their guess was to the crowd. The crowd's
 * split is whatever it was when the result was drawn, so an early read can
 * still move.
 */
export const verdictFor = (r: {
  winner: Side | 'draw';
  correct: boolean;
  upset: boolean;
  guessA: number;
  crowdA: number;
  scoreCrowdA?: number;
}): Verdict => {
  if (r.winner === 'draw') {
    return { label: 'Dead heat', tone: 'good' };
  }
  const near = readMiss(r) <= BULLSEYE_MISS;
  if (r.correct && near) {
    return { label: 'Bullseye', tone: 'great' };
  }
  if (r.correct && r.upset) {
    return { label: 'Beat the crowd', tone: 'great' };
  }
  if (r.correct) {
    return { label: 'Called it', tone: 'good' };
  }
  if (near) {
    return { label: 'Read the room', tone: 'good' };
  }
  if (r.upset) {
    return { label: 'The crowd fell for it', tone: 'miss' };
  }
  return { label: 'Not this time', tone: 'miss' };
};

const points = (n: number): string => `${n} ${n === 1 ? 'point' : 'points'}`;

/**
 * The "so close" line for a result that narrowly missed something, or null.
 * Two cases, which cannot both apply because one needs the winner called and
 * the other needs it lost:
 *  - the winner was called and the read was just outside a Bullseye;
 *  - the winner was lost, but the crowd was split down the middle too.
 * The first only needs the player's own read, as a Bullseye does. The second
 * says something about the crowd, so it waits for enough players to have one
 * (the same floor as an upset). A dead heat is never a near miss.
 */
export const nearMissFor = (r: {
  winner: Side | 'draw';
  correct: boolean;
  guessA: number;
  crowdA: number;
  scoreCrowdA?: number;
  players: number;
}): NearMiss | null => {
  if (r.winner === 'draw') {
    return null;
  }
  if (r.correct) {
    const gap = readMiss(r) - BULLSEYE_MISS;
    return gap >= 1 && gap <= NEAR_BULLSEYE_WINDOW
      ? { kind: 'bullseye', text: `So close: ${points(gap)} from a Bullseye.` }
      : null;
  }
  if (
    r.players >= MIN_PLAYERS_FOR_RECAP &&
    Math.abs(r.crowdA - 50) <= COIN_FLIP_BAND
  ) {
    const lean = Math.round(r.crowdA);
    const hi = Math.max(lean, 100 - lean);
    return { kind: 'coinflip', text: `A coin flip: the crowd split ${hi}/${100 - hi}.` };
  }
  return null;
};

export const EMPTY_BESTS: Bests = { day: 0, streak: 0, perfect: 0, broke: [] };

/** Every winner called. A dead heat counts as called, as it does in scoring. */
export const isPerfectDay = (mine: { battles: { correct: boolean }[] }): boolean =>
  mine.battles.length > 0 && mine.battles.every((b) => b.correct);

/** The one goal worth chasing before the first pick: the Oracle title. */
export const chaseLine = (battles: number): string =>
  `Today: call all ${battles} for Oracle`;

/** Bullseyes in one day that earn "Crowd Whisperer". */
export const WHISPERER_BULLSEYES = 2;

/**
 * The titles one day's results earn, in a fixed order, or an empty list. Worked
 * out from the results every time, never stored: personal records expire, and
 * a title kept longer than the results behind it would quietly lapse.
 *  - Oracle: every winner called (a dead heat counts, as it does in scoring).
 *  - Crowd Whisperer: two or more Bullseyes. A Bullseye only counts toward it
 *    once the crowd is more than the curator's seed (`EARLY_READ_PLAYERS`),
 *    the same bar as "Crowd read nailed", so a split nobody has voted into
 *    cannot be read perfectly.
 *  - Contrarian: called a winner the crowd majority had against. That is
 *    `upset`, which already needs enough players, so it is independent of how
 *    close the read was.
 */
export const titlesFor = (mine: {
  battles: (Parameters<typeof verdictFor>[0] & { players: number })[];
}): DayTitle[] => {
  const titles: DayTitle[] = [];
  if (isPerfectDay(mine)) {
    titles.push({ id: 'oracle', name: 'Oracle', why: 'Called every winner' });
  }
  const bullseyes = mine.battles.filter(
    (b) => b.players >= EARLY_READ_PLAYERS && verdictFor(b).label === 'Bullseye'
  ).length;
  if (bullseyes >= WHISPERER_BULLSEYES) {
    titles.push({
      id: 'whisperer',
      name: 'Crowd Whisperer',
      why: `${bullseyes} Bullseyes`,
    });
  }
  if (mine.battles.some((b) => b.correct && b.upset)) {
    titles.push({
      id: 'contrarian',
      name: 'Contrarian',
      why: 'Beat the crowd on an upset',
    });
  }
  return titles;
};

/**
 * The bests after one more day played. A first day never counts as breaking
 * anything: there has to be an earlier best to beat. Pure, so it can be tested
 * without a database.
 */
export const applyBests = (
  prev: Bests,
  total: number,
  streak: number,
  perfect: boolean
): Bests => {
  const broke: BestKind[] = [];
  if (prev.day > 0 && total > prev.day) {
    broke.push('day');
  }
  if (prev.streak > 0 && streak > prev.streak && streak >= 2) {
    broke.push('streak');
  }
  return {
    day: Math.max(prev.day, total),
    streak: Math.max(prev.streak, streak),
    perfect: prev.perfect + (perfect ? 1 : 0),
    broke,
  };
};

/**
 * The streak as it stands before today's play. Played yesterday and not yet
 * today means it is on the line. Anything older is already gone.
 */
export const streakInfoFor = (
  last: number | null,
  count: number,
  day: number,
  now: Date
): StreakInfo => {
  if (last === null || count <= 0) {
    return { count: 0, atRisk: false };
  }
  if (last === day) {
    return { count, atRisk: false };
  }
  if (last === day - 1) {
    // An old post is never the one that keeps a streak alive.
    return { count, atRisk: day >= gameDayFor(now) };
  }
  return { count: 0, atRisk: false };
};
