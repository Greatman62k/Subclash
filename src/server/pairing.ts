// Pure helpers for turning communities discovered on Reddit's front page into
// a fair fight. No Devvit imports, so it is unit tested directly.

export type Sized = { subscribers: number | null };

/**
 * The two communities closest in size, compared on a log scale (10k against
 * 20k is as far apart as 1M against 2M). Similar-sized communities have the
 * closest week-to-week fights, and a close fight is what gets argued about.
 *
 * Communities without a known member count are ignored. Ties go to the pair
 * that appears first, so the result is stable for a given input order.
 * Returns null when fewer than two communities can be compared.
 */
export const closestInSize = <T extends Sized>(items: T[]): [T, T] | null => {
  const sized = items
    .filter(
      (item): item is T & { subscribers: number } =>
        item.subscribers !== null && item.subscribers > 0
    )
    .map((item, order) => ({ item, order }))
    .sort((x, y) => x.item.subscribers - y.item.subscribers);

  let best: [T, T] | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  let bestOrder = Number.POSITIVE_INFINITY;
  for (let i = 1; i < sized.length; i++) {
    const lo = sized[i - 1];
    const hi = sized[i];
    if (!lo || !hi) {
      continue;
    }
    const gap = Math.log(hi.item.subscribers / lo.item.subscribers);
    const order = Math.min(lo.order, hi.order);
    if (gap < bestGap || (gap === bestGap && order < bestOrder)) {
      best = [lo.item, hi.item];
      bestGap = gap;
      bestOrder = order;
    }
  }
  return best;
};

/**
 * Which community stands on the left (side A). Without this the smaller one
 * would always be A, and A is the side players tap first.
 */
export const orderForDay = <T>(pair: [T, T], day: number): [T, T] =>
  Math.abs(day) % 2 === 0 ? pair : [pair[1], pair[0]];

/** Lore for a community pitch. Who pitched it is shown separately. */
export const PITCH_LORE =
  "Yesterday's comment section voted this fight in. Today it gets settled.";

export type Staked = { statA: number; statB: number };

/**
 * How lopsided a battle is, on a log scale. A big gap is an easy call and a
 * narrow one is a hard call. A zero stat is treated as one so it never divides
 * by zero.
 */
export const gapOf = (battle: Staked): number => {
  const scale = Math.max(1, Math.abs(battle.statA), Math.abs(battle.statB));
  return Math.abs(battle.statA - battle.statB) / scale;
};

/** A stat ratio at or above this is a blowout: the winner is obvious. */
export const BLOWOUT_RATIO = 10;
/** At most this many blowouts in a day, so the day isn't all easy calls. */
export const MAX_BLOWOUTS = 1;

/** True when one side leads by BLOWOUT_RATIO times or more. */
export const isBlowout = (battle: Staked): boolean => {
  // A multiplicative ratio only has a useful interpretation for non-negative
  // counts. Net Reddit post scores can be negative, so don't classify those
  // matchups as blowouts.
  if (battle.statA < 0 || battle.statB < 0) {
    return false;
  }
  const hi = Math.max(battle.statA, battle.statB);
  const lo = Math.max(1, Math.min(battle.statA, battle.statB));
  return hi / lo >= BLOWOUT_RATIO;
};

/**
 * Orders a day easy to hard: the widest gap first, the narrowest last, so the
 * day builds. The sort is stable, so ties keep their incoming order.
 */
export const easiestFirst = <T extends Staked>(battles: T[]): T[] =>
  battles
    .map((battle, order) => ({ battle, order, gap: gapOf(battle) }))
    .sort((x, y) => y.gap - x.gap || x.order - y.order)
    .map((entry) => entry.battle);
