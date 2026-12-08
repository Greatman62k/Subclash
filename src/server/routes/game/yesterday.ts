import type { YesterdayStanding } from '../../../shared/game';
import { editionFor } from '../../../shared/game';
import { beatFromScores } from '../../core/bests';
import type { Previous } from '../../core/hive';
import { resultFor } from './results';
import { parseStored } from './stored-play';

/**
 * Where the player's finished day stands among everyone, for the splash, from
 * the edition loadPrevious read for them (`day` is today's: the standing is
 * about the day before). Null when there is no such edition, they did not play
 * it, it is not finalized, too few people played, or their play has already
 * expired (per-player data keeps 30 days).
 */
export const yesterdayStanding = (previous: Previous | null, day: number): YesterdayStanding | null => {
  if (!previous) return null;
  try {
    const stored = parseStored(previous.play);
    if (!stored) return null;
    const mine = resultFor(previous.battles, previous.agg, stored, day - 1);
    const beat = beatFromScores(previous.scores, mine.total, previous.agg.players);
    if (!beat) return null;
    return { edition: editionFor(day - 1), total: mine.total, maxTotal: mine.maxTotal, beat };
  } catch (error) {
    console.error('yesterdayStanding failed', error);
    return null;
  }
};
