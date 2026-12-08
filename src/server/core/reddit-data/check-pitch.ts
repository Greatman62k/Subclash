import { needsPosts, parseMetricId, windowOfMetric, winnerFor } from '../../../shared/game';
import type { MetricId, Window } from '../../../shared/game';
import { isCurated } from '../../content';
import { loadFighter, statFor } from './fighter';
import type { Fighter } from './fighter';

/**
 * - `quiet`: a community has too few posts in the chosen window for that stat.
 * - `metric-unavailable`: a stat that needs no posts (members) is missing.
 * - `tie`: both numbers are equal right now (0 to 0 is the usual case). A tie
 *   is never built into a battle, so the pitch would be dropped.
 */
export type PitchCheck = 'ok' | 'curated' | 'unreadable' | 'metric-unavailable' | 'quiet' | 'tie';

/**
 * True when both communities of a pitch can be read for its window and aren't
 * already curated. A pass is only a guide: the numbers are read again when
 * tomorrow's post is built, and a quiet window can still come up empty then.
 */
export const checkPitch = async (
  pitch: {
    a: string;
    b: string;
    metric?: MetricId;
  },
  loader: (name: string, window?: Window) => Promise<Fighter | null> = loadFighter
): Promise<PitchCheck> => {
  if (isCurated(pitch)) {
    return 'curated';
  }
  const window = pitch.metric ? windowOfMetric(pitch.metric) : 'week';
  const [fa, fb] = await Promise.all([
    loader(pitch.a, window),
    loader(pitch.b, window),
  ]);
  if (!fa || !fb) return 'unreadable';
  if (pitch.metric) {
    const judge = parseMetricId(pitch.metric);
    if (!judge) return 'metric-unavailable';
    const statA = statFor(fa, pitch.metric);
    const statB = statFor(fb, pitch.metric);
    if (statA === null || statB === null) {
      return needsPosts(judge) ? 'quiet' : 'metric-unavailable';
    }
    if (winnerFor(judge, statA, statB) === 'draw') {
      return 'tie';
    }
  }
  return 'ok';
};
