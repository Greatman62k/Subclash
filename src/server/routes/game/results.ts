import type { BattleOutcome, BattleResult, MyResult } from '../../../shared/game';
import {
  battleWeight,
  closestSplit,
  crowdPercentExcludingPick,
  isUpset,
  maxTotalFor,
  scoreBattle,
  winnerOfBattle,
} from '../../../shared/game';
import { publicBattle } from '../../content';
import type { BattleDef } from '../../content';
import { crowdFor } from '../../core/hive';
import type { Agg } from '../../core/hive';
import { FALLBACK_PICK } from './stored-play';
import type { StoredPlay } from './stored-play';

/**
 * Scores a stored play. Winner calls use the post-time Reddit snapshot. Crowd
 * estimates remain provisional while the edition is live and are graded
 * against the other players' votes, excluding this player's own vote. The
 * final score freezes when the edition closes.
 */
export const resultFor = (
  battles: BattleDef[],
  agg: Agg,
  stored: StoredPlay,
  day: number
): MyResult => {
  const results: BattleResult[] = battles.map((battle, i) => {
    const pick = stored.picks[i] ?? FALLBACK_PICK;
    const stats = agg.battles[i];
    const winner = winnerOfBattle(battle);
    const players = (stats?.backersA ?? 0) + (stats?.backersB ?? 0);
    const crowdA = crowdFor(battle, stats);
    const scoreCrowdA = crowdPercentExcludingPick(
      stats?.backersA ?? 0, players, pick.side, battle.seed
    );
    const { callPoints, crowdPoints, points, max } = scoreBattle(
      day, i, pick.side, winner, pick.guessA, scoreCrowdA
    );
    return {
      ...publicBattle(battle),
      pick: pick.side,
      guessA: pick.guessA,
      statA: battle.statA,
      statB: battle.statB,
      winner,
      correct: winner === 'draw' || pick.side === winner,
      crowdA,
      scoreCrowdA,
      backersA: stats?.backersA ?? 0,
      backersB: stats?.backersB ?? 0,
      players,
      topA: battle.topA,
      topB: battle.topB,
      callPoints,
      crowdPoints,
      points,
      max,
      showdown: battleWeight(day, i) > 1,
      upset: isUpset(crowdA, winner, players),
    };
  });

  const upsetIndex = results.findIndex((r) => r.upset);
  return {
    total: results.reduce((sum, r) => sum + r.points, 0),
    maxTotal: maxTotalFor(day),
    streak: stored.streak,
    battles: results,
    upset: upsetIndex >= 0 ? upsetIndex : null,
    fight: closestSplit(
      results.map((r) => ({ leanA: r.crowdA, players: r.players }))
    ),
  };
};

/**
 * How each battle ended, for a closed edition someone never played. Built from
 * the frozen aggregate only, so it holds no usernames and no individual picks.
 */
export const outcomeFor = (battles: BattleDef[], agg: Agg): BattleOutcome[] =>
  battles.map((battle, i) => {
    const stats = agg.battles[i];
    return {
      winner: winnerOfBattle(battle),
      leanA: Math.round(crowdFor(battle, stats)),
      players: (stats?.backersA ?? 0) + (stats?.backersB ?? 0),
    };
  });
