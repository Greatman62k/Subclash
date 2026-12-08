// SubClash: XP and ranks. Pure, so the server (which banks XP when an edition
// is finalized) and the client (which draws the bar) use the same numbers.

import { MAX_TOTAL_EVER } from './constants';

/** Rank names, lowest first. The list length is the top level. */
export const RANK_NAMES = [
  'Rookie',
  'Scrapper',
  'Contender',
  'Brawler',
  'Challenger',
  'Veteran',
  'Gladiator',
  'Champion',
  'Warlord',
  'Legend',
] as const;

export const MAX_LEVEL = RANK_NAMES.length;

/** Extra XP for a day on which every winner was called. */
export const PERFECT_DAY_XP = 50;

/** Extra XP for each day of streak after the first... */
export const STREAK_XP_PER_DAY = 10;

/** ...for up to this many days, so a streak adds at most 60 XP a day. */
export const STREAK_XP_DAYS = 6;

/**
 * Extra XP, banked once, when a player's pitch is picked and runs as a battle.
 * One pitch runs a day across every player, so this is rare: it is worth about
 * a third of a good day, and it takes a Rookie to the first rank-up on its own.
 */
export const PITCH_PICKED_XP = 100;

/** Picked pitches it takes to earn the Pitch Master badge. */
export const PITCH_MASTER_PICKS = 1;

/** The badge's name, in one place for every screen that shows it. */
export const PITCH_MASTER_NAME = 'Pitch Master';

/** Stored XP never grows past this, so a bad value can never run away. */
export const MAX_STORED_XP = 1_000_000;

const wholeBetween = (value: number, low: number, high: number): number =>
  Math.min(Math.max(Math.floor(Number.isFinite(value) ? value : 0), low), high);

/** XP as a safe whole number: never negative, never NaN, never past MAX_STORED_XP. */
export const cleanXp = (value: number): number =>
  wholeBetween(value, 0, MAX_STORED_XP);

/** True once a player has had enough pitches picked to wear the Pitch Master badge. */
export const isPitchMaster = (picked: number): boolean =>
  Number.isFinite(picked) && picked >= PITCH_MASTER_PICKS;

/**
 * The XP one day is worth: the day's points (0 to 300, or 400 on a Showdown day), plus a streak bonus
 * (10 a day after the first, up to 60) and 50 for a perfect day.
 */
export const xpForDay = (day: {
  total: number;
  streak: number;
  perfect: boolean;
}): number =>
  wholeBetween(day.total, 0, MAX_TOTAL_EVER) +
  wholeBetween(day.streak - 1, 0, STREAK_XP_DAYS) * STREAK_XP_PER_DAY +
  (day.perfect ? PERFECT_DAY_XP : 0);

/** Total XP needed to reach a level: 0, 100, 300, 600, 1000, 1500, ... (level 1 is the start). */
export const xpToReach = (level: number): number => {
  const l = wholeBetween(level, 1, MAX_LEVEL);
  return 50 * l * (l - 1);
};

export type Rank = {
  level: number;
  name: string;
  xp: number;
  /** XP earned inside this level. */
  into: number;
  /** XP this level is wide; 0 at the top level. */
  span: number;
  /** XP still needed for the next level; 0 at the top level. */
  toNext: number;
  /** How full the bar is, 0 to 1 (always 1 at the top level). */
  frac: number;
  max: boolean;
  nextName: string | null;
};

export const rankName = (level: number): string =>
  RANK_NAMES[wholeBetween(level, 1, MAX_LEVEL) - 1] ?? RANK_NAMES[0];

/** Where a player stands for a given amount of XP. */
export const rankFor = (rawXp: number): Rank => {
  const xp = cleanXp(rawXp);
  let level = 1;
  for (let next = MAX_LEVEL; next > 1; next--) {
    if (xp >= xpToReach(next)) {
      level = next;
      break;
    }
  }
  const max = level >= MAX_LEVEL;
  const floor = xpToReach(level);
  const span = max ? 0 : xpToReach(level + 1) - floor;
  const into = xp - floor;
  return {
    level,
    name: rankName(level),
    xp,
    into,
    span,
    toNext: max ? 0 : span - into,
    frac: max ? 1 : into / span,
    max,
    nextName: max ? null : rankName(level + 1),
  };
};
