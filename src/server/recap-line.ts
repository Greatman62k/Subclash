import { formatPair, parseMetricId, unitOf } from '../shared/game';

type RecapBattle = {
  a: string;
  b: string;
  metric: string;
  statA: number;
  statB: number;
  question?: string | undefined;
  unit?: string | undefined;
};

/**
 * One battle's line in the recap. The winner's number comes first. Two numbers
 * that would round alike are shown with the digits that tell them apart, and a
 * battle where the lower number wins says so, because "3 vs 7" reads as a loss
 * for the 3 otherwise.
 */
export const battleRecapLine = (battle: RecapBattle, winner: 'A' | 'B' | 'draw'): string => {
  const unit = unitOf(battle);
  if (winner === 'draw') {
    return `r/${battle.a} and r/${battle.b} tied on ${unit}.`;
  }
  const [shownA, shownB] = formatPair(battle.statA, battle.statB);
  const [won, lost] = winner === 'A' ? [battle.a, battle.b] : [battle.b, battle.a];
  const numbers = winner === 'A' ? `${shownA} vs ${shownB}` : `${shownB} vs ${shownA}`;
  const rule = parseMetricId(battle.metric)?.direction === 'fewer' ? ' (lower wins)' : '';
  return `**r/${won}** beat r/${lost}: ${numbers} ${unit}${rule}.`;
};
