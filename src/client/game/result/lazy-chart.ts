import { lazy, type ComponentType } from 'react';

type Charts = typeof import('../../charts');

/**
 * A chart component that loads on demand. The one place that names the
 * charts module, so the chart code stays out of the first bundle and the
 * four lazy charts cannot drift apart.
 *
 *   const ScoreChart = lazyChart((m) => m.ScoreChart);
 */
export const lazyChart = <P extends object>(pick: (charts: Charts) => ComponentType<P>) =>
  lazy(() => import('../../charts').then((charts) => ({ default: pick(charts) })));
