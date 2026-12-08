import { POINTS_PER_BATTLE } from '../../shared/game';

export type MedalTier = 'hi' | 'mid' | 'lo';

/**
 * Gold from 80% of what the battle could pay, silver from 50%, bronze below.
 * That is 80 and 50 points on a normal battle, and 160 and 100 on the Showdown,
 * so a double-stakes battle is judged by how well it was played, not how big it is.
 */
export const tierOf = (points: number, max: number = POINTS_PER_BATTLE): MedalTier =>
  points >= max * 0.8 ? 'hi' : points >= max * 0.5 ? 'mid' : 'lo';
