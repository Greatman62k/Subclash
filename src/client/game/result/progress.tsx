import type { GameState, MyResult } from '../../../shared/game';
import { formatCountdown, msUntilNextClash } from '../../../shared/game';

type ProgressProps = { state: GameState; mine: MyResult };

/** Milestones, personal bests and the countdown to the next clash. */
export const Progress = ({ state, mine }: ProgressProps) => (
  <section className="progress" aria-label="Your progress">
    {state.players >= 10 ? (
      <p className="milestone" aria-live="polite">
        {state.players >= 25
          ? 'Community milestone: 25 players joined today.'
          : 'Community milestone: 10 players joined today.'}
      </p>
    ) : null}
    {state.bests.day > 0 ? (
      <p className="optional-goal">
        Optional goal: beat your best day of {state.bests.day} points.
      </p>
    ) : (
      <p className="optional-goal">Optional goal: call all three winners.</p>
    )}
    <ul className="stat-tiles">
      <li className="stat-tile">
        <span className="stat-value">{formatCountdown(msUntilNextClash(new Date()))}</span>
        <span className="stat-label">Next clash</span>
      </li>
      <li className="stat-tile">
        <span className="stat-value">{state.players}</span>
        <span className="stat-label">{state.players === 1 ? 'player' : 'players'} today</span>
      </li>
      <li className="stat-tile hot">
        <span className="stat-value">{mine.streak}</span>
        <span className="stat-label">{mine.streak === 1 ? 'day' : 'days'} in a row</span>
      </li>
    </ul>
    {state.bests.day > 0 ? (
      <ul className="stat-tiles bests">
        <li className="stat-tile">
          <span className="stat-value">{state.bests.day}</span>
          <span className="stat-label">Best day</span>
        </li>
        <li className="stat-tile">
          <span className="stat-value">{state.bests.streak}</span>
          <span className="stat-label">Longest streak</span>
        </li>
        <li className="stat-tile">
          <span className="stat-value">{state.bests.perfect}</span>
          <span className="stat-label">Perfect days</span>
        </li>
      </ul>
    ) : null}
  </section>
);
