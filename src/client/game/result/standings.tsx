import { Suspense } from 'react';
import type { GameState } from '../../../shared/game';
import { lastFightLine } from '../../../shared/game';
import { Fold } from '../fold';
import { lazyChart } from './lazy-chart';

const StandingsChart = lazyChart((m) => m.StandingsChart);

type StandingsProps = { war: GameState['war']; last: GameState['last'] };

/** All-time wins and losses per community, and yesterday's closest fight. */
export const Standings = ({ war, last }: StandingsProps) =>
  war.length > 0 ? (
    <Fold title="Standings" hint="all-time wins and losses">
      <Suspense fallback={<p className="sub">Loading standings…</p>}><StandingsChart war={war} /></Suspense>
      {last ? (
        <p className="sub">{lastFightLine(last)}</p>
      ) : null}
    </Fold>
  ) : null;
