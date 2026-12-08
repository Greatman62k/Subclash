import { Suspense } from 'react';
import type { MyResult } from '../../../shared/game';
import { lazyChart } from './lazy-chart';

const CrowdReadChart = lazyChart((m) => m.CrowdReadChart);
const CrowdReadKey = lazyChart((m) => m.CrowdReadKey);
const ScoreChart = lazyChart((m) => m.ScoreChart);

/** The player's own day in charts. The chart code loads on demand. */
export const DayCharts = ({ mine }: { mine: MyResult }) => (
  <section className="card viz" aria-labelledby="viz-title">
    <h2 className="card-title" id="viz-title">
      Your day in charts
    </h2>
    <h3 className="viz-sub">Where your points came from</h3>
    <Suspense fallback={<p className="sub">Loading chart…</p>}><ScoreChart battles={mine.battles} /></Suspense>
    <h3 className="viz-sub">Your read against the crowd</h3>
    <Suspense fallback={<p className="sub">Loading chart…</p>}><CrowdReadChart battles={mine.battles} /></Suspense>
    <Suspense fallback={null}><CrowdReadKey /></Suspense>
  </section>
);
