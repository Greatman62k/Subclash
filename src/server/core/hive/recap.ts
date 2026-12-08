import type { LastRecap } from '../../../shared/game';
import { winnerOfBattle } from '../../../shared/game';
import { crowdFor } from './aggregate';
import type { Previous } from './previous';

/**
 * Yesterday's closest fight, shown on the pick screen as a teaser. Null when
 * there is no edition before this one (see loadPrevious), or nobody played a
 * battle of it. The same for every viewer.
 */
export const recapFrom = (previous: Pick<Previous, 'battles' | 'agg'> | null): LastRecap | null => {
  if (!previous) {
    return null;
  }
  const { battles, agg } = previous;
  let bestIndex = -1;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let i = 0; i < battles.length; i++) {
    const battle = battles[i];
    const stats = agg.battles[i];
    const players = (stats?.backersA ?? 0) + (stats?.backersB ?? 0);
    if (!battle || players < 1) {
      continue;
    }
    const gap = Math.abs(crowdFor(battle, stats) - 50);
    if (gap < bestGap) {
      bestIndex = i;
      bestGap = gap;
    }
  }
  const battle = battles[bestIndex];
  if (!battle) {
    return null;
  }
  const stats = agg.battles[bestIndex];
  return {
    a: battle.a,
    b: battle.b,
    winner: winnerOfBattle(battle),
    leanA: Math.round(crowdFor(battle, stats)),
    players: (stats?.backersA ?? 0) + (stats?.backersB ?? 0),
  };
};
