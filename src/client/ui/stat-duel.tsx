import type { BattleResult, Side } from '../../shared/game';
import { formatPair, nameOf, unitOf } from '../../shared/game';
import { sideColor } from '../format';

type StatDuelProps = { result: BattleResult };

/** The real numbers: two bars sized against each other, winner marked. */
export const StatDuel = ({ result }: StatDuelProps) => {
  const minimum = Math.min(0, result.statA, result.statB);
  const maximum = Math.max(0, result.statA, result.statB);
  const range = Math.max(1, maximum - minimum);
  const zero = ((0 - minimum) / range) * 100;
  const unit = unitOf(result);
  const [textA, textB] = formatPair(result.statA, result.statB);
  const rows: { side: Side; value: number; text: string }[] = [
    { side: 'A', value: result.statA, text: textA },
    { side: 'B', value: result.statB, text: textB },
  ];
  return (
    <div
      className={result.winner === 'draw' ? 'duel draw' : 'duel'}
      role="img"
      aria-label={duelLabel(result)}
    >
      {rows.map(({ side, value, text }) => (
        <div
          className={
            result.winner === side ? 'duel-row winner' : 'duel-row'
          }
          key={side}
        >
          <span className="duel-name">
            {nameOf(result, side)}
            {result.winner === side ? (
              <span className="winner-tag">Winner</span>
            ) : null}
          </span>
          <span className="duel-track">
            <span className="duel-zero" style={{ left: `${zero}%` }} />
            <span
              className="duel-fill"
              style={{
                left: `${value < 0 ? ((value - minimum) / range) * 100 : zero}%`,
                width: `${value === 0 ? 0 : Math.abs(value) / range * 100}%`,
                transformOrigin: value < 0 ? 'right center' : 'left center',
                background: sideColor(side),
              }}
            />
          </span>
          <span className="duel-value">
            {text} <span className="duel-unit">{unit}</span>
          </span>
        </div>
      ))}
    </div>
  );
};

const duelLabel = (r: BattleResult): string => {
  const outcome =
    r.winner === 'draw' ? 'A dead heat.' : `${nameOf(r, r.winner)} wins.`;
  const [a, b] = formatPair(r.statA, r.statB);
  return `${r.a} ${a} versus ${r.b} ${b} ${unitOf(r)}. ${outcome}`;
};
