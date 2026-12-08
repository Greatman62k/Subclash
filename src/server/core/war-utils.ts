import { winnerOfBattle } from '../../shared/game';
import type { BattleDef } from '../content';

export type WarCounters = {
  wins: Record<string, string>;
  losses: Record<string, string>;
  names: Record<string, string>;
  icons: Record<string, string>;
};

const count = (value: string | undefined): number => {
  const parsed = Number.parseInt(value ?? '0', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
};

/** Apply a post's results on top of existing counters without double-counting a community's base total. */
export const accumulateWarResults = (
  battles: Pick<BattleDef, 'a' | 'b' | 'statA' | 'statB' | 'winner' | 'iconA' | 'iconB'>[],
  current: Pick<WarCounters, 'wins' | 'losses'>
): WarCounters => {
  // Return only fields touched by this post. Writing whole all-time hashes
  // back on every edition would make each update grow with the full history.
  const next: WarCounters = { wins: {}, losses: {}, names: {}, icons: {} };

  for (const battle of battles) {
    const winner = winnerOfBattle(battle);
    if (winner === 'draw') continue;

    const won = winner === 'A' ? battle.a : battle.b;
    const lost = winner === 'A' ? battle.b : battle.a;
    const wonKey = won.toLowerCase();
    const lostKey = lost.toLowerCase();

    const previousWins = next.wins[wonKey] === undefined
      ? count(current.wins[wonKey])
      : count(next.wins[wonKey]);
    const previousLosses = next.losses[lostKey] === undefined
      ? count(current.losses[lostKey])
      : count(next.losses[lostKey]);
    next.wins[wonKey] = String(previousWins + 1);
    next.losses[lostKey] = String(previousLosses + 1);
    next.names[wonKey] = won;
    next.names[lostKey] = lost;
    if (battle.iconA) next.icons[battle.a.toLowerCase()] = battle.iconA;
    if (battle.iconB) next.icons[battle.b.toLowerCase()] = battle.iconB;
  }

  return next;
};
