// SubClash: scoring a call and a crowd read, and the crowd-split math.

import {
  BATTLES_PER_DAY,
  CALL_POINTS,
  CROWD_POINTS,
  CROWD_TOLERANCE,
  EARLY_READ_PLAYERS,
  MIN_PLAYERS_FOR_RECAP,
  POINTS_PER_BATTLE,
  SEED_WEIGHT,
  SHOWDOWN_FROM_DAY,
  SHOWDOWN_MULTIPLIER,
} from './constants';
import type { Side } from './types';

/** True when too few people have played for a split to be called the crowd. */
export const isEarlyRead = (players: number): boolean =>
  players < EARLY_READ_PLAYERS;

/** " (early read)" after a split that is still mostly the estimate, else "". */
export const earlyNote = (players: number): string =>
  isEarlyRead(players) ? ' (early read)' : '';

export const clampPercent = (n: number): number =>
  Math.min(100, Math.max(0, n));

/** Who wins on the stat. Equal numbers are a draw. */
export const winnerOf = (statA: number, statB: number): Side | 'draw' =>
  statA === statB ? 'draw' : statA > statB ? 'A' : 'B';

/**
 * The winner of a battle. Battles built after the winner was stored carry it,
 * locked at build time. Older ones are worked out from their two numbers.
 */
export const winnerOfBattle = (battle: {
  statA: number;
  statB: number;
  winner?: Side | 'draw' | undefined;
}): Side | 'draw' => battle.winner ?? winnerOf(battle.statA, battle.statB);

/** 40 for calling the winner. A draw pays everyone, since nobody was wrong. */
export const scoreCall = (pick: Side, winner: Side | 'draw'): number =>
  winner === 'draw' || pick === winner ? CALL_POINTS : 0;

/** Up to 60 for reading the crowd, losing points as the guess drifts off. */
export const scoreCrowd = (guessA: number, crowdA: number): number =>
  Math.max(
    0,
    Math.round(CROWD_POINTS * (1 - Math.abs(guessA - crowdA) / CROWD_TOLERANCE))
  );

/** True when this game day has a Showdown (see SHOWDOWN_FROM_DAY). */
export const hasShowdown = (day: number): boolean => day >= SHOWDOWN_FROM_DAY;

/** What one battle's points are multiplied by: the Showdown is the last battle of a day that has one. */
export const battleWeight = (day: number, index: number): number =>
  hasShowdown(day) && index === BATTLES_PER_DAY - 1 ? SHOWDOWN_MULTIPLIER : 1;

/** The most one battle can pay on that day. */
export const maxPointsFor = (day: number, index: number): number =>
  POINTS_PER_BATTLE * battleWeight(day, index);

/** The most a whole day can pay, which is what the score ring is out of. */
export const maxTotalFor = (day: number): number => {
  let total = 0;
  for (let index = 0; index < BATTLES_PER_DAY; index++) {
    total += maxPointsFor(day, index);
  }
  return total;
};

/**
 * One battle's score: the call and the crowd read, each times the battle's
 * weight. The one place the rule lives, shared by what a player sees and by
 * what the finalized day banks, so the two can never disagree.
 */
export const scoreBattle = (
  day: number,
  index: number,
  pick: Side,
  winner: Side | 'draw',
  guessA: number,
  crowdA: number
): { callPoints: number; crowdPoints: number; points: number; max: number } => {
  const weight = battleWeight(day, index);
  const callPoints = scoreCall(pick, winner) * weight;
  const crowdPoints = scoreCrowd(guessA, crowdA) * weight;
  return {
    callPoints,
    crowdPoints,
    points: callPoints + crowdPoints,
    max: POINTS_PER_BATTLE * weight,
  };
};

/** How many virtual votes the seed is still worth with this many real players. */
export const seedWeight = (players: number): number =>
  SEED_WEIGHT * Math.max(0, 1 - players / EARLY_READ_PLAYERS);

/**
 * Percent of players backing A: real votes blended with the curator's seed,
 * which fades to nothing at EARLY_READ_PLAYERS. `backersA` and `players` are
 * counts; `seed` is a 0-100 percentage.
 */
export const crowdPercent = (
  backersA: number,
  players: number,
  seed: number
): number => {
  const weight = seedWeight(players);
  return (seed * weight + backersA * 100) / (weight + players);
};

/**
 * The crowd estimate used to grade one player's prediction. Their own vote is
 * removed from both the real-vote count and the seed-fade calculation, so a
 * player cannot improve their score by voting for the side they predicted.
 */
export const crowdPercentExcludingPick = (
  backersA: number,
  players: number,
  pick: Side,
  seed: number
): number => crowdPercent(
  Math.max(0, backersA - (pick === 'A' ? 1 : 0)),
  Math.max(0, players - 1),
  seed
);

/** Calculate a streak without allowing an older edition to overwrite a newer one. */
export const streakAfterPlay = (
  last: number | null,
  count: number,
  day: number
): { last: number; count: number } => {
  if (last === null) return { last: day, count: 1 };
  if (last === day) return { last, count: Math.max(1, count) };
  if (last === day - 1) return { last: day, count: Math.max(0, count) + 1 };
  if (last > day) return { last, count: Math.max(0, count) };
  return { last: day, count: 1 };
};

/**
 * Index of the battle with the closest split among battles with enough
 * players, or null. Ties go to the earliest battle.
 */
export const closestSplit = (
  leans: { leanA: number; players: number }[]
): number | null => {
  let best: number | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let i = 0; i < leans.length; i++) {
    const l = leans[i];
    if (!l || l.players < MIN_PLAYERS_FOR_RECAP) {
      continue;
    }
    const gap = Math.abs(l.leanA - 50);
    if (gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  }
  return best;
};

/** True when a clear crowd majority backed the community that lost. */
export const isUpset = (
  crowdA: number,
  winner: Side | 'draw',
  players: number
): boolean => {
  if (winner === 'draw' || players < MIN_PLAYERS_FOR_RECAP) {
    return false;
  }
  const favoured: Side | null = crowdA > 55 ? 'A' : crowdA < 45 ? 'B' : null;
  return favoured !== null && favoured !== winner;
};
