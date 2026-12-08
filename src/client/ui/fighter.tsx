import type { CSSProperties } from 'react';
import type { Side } from '../../shared/game';
import { Crest } from './brand';

type FighterProps = {
  name: string;
  icon?: string | undefined;
  side: Side;
  selected: boolean;
  dimmed: boolean;
  /**
   * Counts the picks made on this fighter (0 or left out: none yet). Every new
   * number replays the lunge and the spark burst, even for a re-tap.
   */
  hit?: number;
  onPick: () => void;
};

/** The sparks thrown off a pick, one per direction; their angles live in the CSS. */
const SPARKS = [0, 1, 2, 3, 4, 5, 6, 7];

export const Fighter = ({
  name,
  icon,
  side,
  selected,
  dimmed,
  hit = 0,
  onPick,
}: FighterProps) => (
  <button
    type="button"
    // The odd and even classes run the same animation under two names, so a
    // new pick restarts it without remounting the button (which would drop focus).
    className={`fighter ${side === 'A' ? 'a' : 'b'}${selected ? ' selected' : ''}${dimmed ? ' dimmed' : ''}${hit > 0 ? (hit % 2 === 1 ? ' hit-odd' : ' hit-even') : ''}`}
    aria-pressed={selected}
    onClick={onPick}
  >
    <Crest name={name} icon={icon} />
    <span className={name.length > 15 ? 'fighter-name long' : 'fighter-name'}>
      {name}
    </span>
    {hit > 0 ? (
      <span key={hit} className="pick-burst" aria-hidden="true">
        <span className="pick-flash" />
        {SPARKS.map((n) => (
          <i key={n} className="pick-spark" style={{ '--a': `${n * 45 + 22.5}deg` } as CSSProperties} />
        ))}
      </span>
    ) : null}
  </button>
);
