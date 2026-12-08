import { navigateTo } from '@devvit/web/client';
import type { GameState } from '../../../shared/game';

/** Other players' hot takes from the comments, each linking to its thread. */
export const Takes = ({ takes }: { takes: GameState['takes'] }) =>
  takes.length > 0 ? (
    <div className="card takes">
      <h2 className="card-title">What people are saying</h2>
      <ul className="take-list">
        {takes.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className="take"
              onClick={() => navigateTo(t.url)}
            >
              <span className="take-text">“{t.text}”</span>
              <span className="take-meta">
                u/{t.author} · {t.score} {t.score === 1 ? 'point' : 'points'}{' '}
                · tap to reply
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  ) : null;
