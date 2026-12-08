import type { GameState } from '../../shared/game';
import {
  earlyNote,
  editionFor,
  formatCountdown,
  gameDayFor,
  msUntilNextClash,
  nameOf,
  nextClashAt,
} from '../../shared/game';
import { formatLocalTime } from '../format';
import { StatusEmblem } from '../ui';
import { useNow } from '../use-now';
import { closeView } from './actions';

type LoadErrorProps = { message: string; onRetry: () => void };

/** The edition could not be loaded. */
export const LoadError = ({ message, onRetry }: LoadErrorProps) => (
  <section className="screen status failed">
    <StatusEmblem kind="error" />
    <p className="notice" role="alert">{message}</p>
    <button className="btn" onClick={onRetry}>
      Try again
    </button>
  </section>
);

type ClosedEditionProps = { state: GameState };

/** How the day ended, battle by battle, for a player who missed it. Aggregate only. */
const Outcome = ({ state }: ClosedEditionProps) => {
  const outcome = state.outcome;
  if (!outcome || outcome.length !== state.battles.length) {
    return null;
  }
  return (
    <ol className="outcome" aria-label="How the day ended">
      {state.battles.map((battle, i) => {
        const o = outcome[i];
        if (!o) {
          return null;
        }
        const winner = o.winner === 'draw' ? 'Dead heat' : `${nameOf(battle, o.winner)} won`;
        const split =
          o.players === 0
            ? 'nobody played this one'
            : `crowd ${o.leanA}/${100 - o.leanA}${earlyNote(o.players)}`;
        return (
          <li key={`${i}-${battle.a}-${battle.b}`} className="outcome-row">
            <span className="outcome-names">
              {battle.a} <span className="vs-inline">vs</span> {battle.b}
            </span>
            <span className="outcome-winner">{winner}</span>
            <span className="outcome-split">{split}</span>
          </li>
        );
      })}
    </ol>
  );
};

/** The edition is archived: a player who never played it can only look. */
export const ClosedEdition = ({ state }: ClosedEditionProps) => {
  const now = useNow();
  // An older post closes after today's clash is already up, so there is nothing to wait for.
  const todayIsUp = editionFor(gameDayFor(now)) > state.dayNumber;
  return (
    <section className="screen status closed">
      <StatusEmblem kind="closed" />
      <p className="kicker">Edition #{state.dayNumber}</p>
      <h1 className="question">This clash has closed.</h1>
      <div className="status-panel">
        <p className="sub">This post is now an archive. New picks, chart votes and pitches are no longer accepted.</p>
        <Outcome state={state} />
        <p className="sub status-next">
          {todayIsUp
            ? "Today's clash is up. Find it in the feed."
            : `Next clash in ${formatCountdown(msUntilNextClash(now))} (${formatLocalTime(nextClashAt(now), now)}, your time).`}
        </p>
      </div>
      <button className="btn secondary" onClick={closeView}>Close</button>
    </section>
  );
};

/** The edition is on its way: the mark pulses inside the steel medallion. */
export const Loading = () => (
  <section className="screen status loading" role="status">
    <StatusEmblem kind="loading" />
    <p className="kicker">Loading the arena...</p>
  </section>
);
