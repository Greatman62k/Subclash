// How hot a streak's flame burns. The tiers follow the streak badges (3, 7 and 14 days), so if
// the badge days change the flames change with them. Pure, so it can be tested without a browser.

import { BADGES, nextBadge } from '../format';

export type FlameTier = 'ember' | 'lit' | 'blaze' | 'inferno';

const TIERS: readonly FlameTier[] = ['ember', 'lit', 'blaze', 'inferno'];

/** The flame for a streak: an ember for the first days, one more tier for every badge reached. Null with no streak. */
export const flameTier = (streak: number): FlameTier | null => {
  if (!(streak >= 1)) {
    return null;
  }
  const reached = BADGES.filter((b) => streak >= b.days).length;
  return TIERS[Math.min(reached, TIERS.length - 1)] ?? 'ember';
};

/** The two lines beside a flame: what the streak is, and what is next for it. */
export const streakLine = (streak: number): { title: string; hint: string } => {
  const goal = nextBadge(streak);
  const left = goal ? goal.days - streak : 0;
  return {
    title: streak === 1 ? 'Streak started' : `${streak}-day streak`,
    hint: goal
      ? `${left} more ${left === 1 ? 'day' : 'days'} for ${goal.name}`
      : 'Top streak badge earned',
  };
};
