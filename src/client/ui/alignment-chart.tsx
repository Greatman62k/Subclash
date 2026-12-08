import { Fragment, useState, type CSSProperties } from 'react';
import type { Chart } from '../../shared/chart';
import {
  CHART_CELLS,
  cellLabel,
  cellShares,
  chartVerdict,
  topCells,
} from '../../shared/chart';
import { playTap } from '../sound';
import { Crest } from './brand';

type AlignmentChartProps = {
  chart: Chart;
  busy: boolean;
  error: string | null;
  onPlace: (cell: number) => void;
};

/**
 * Pick a square for today's community, then see where everyone else put it.
 * The crowd stays hidden until you've chosen, so it can't steer you.
 */
export const AlignmentChart = ({
  chart,
  busy,
  error,
  onPlace,
}: AlignmentChartProps) => {
  const [choice, setChoice] = useState<number | null>(null);
  const { counts, mine, community } = chart;
  const shares = counts ? cellShares(counts) : null;
  const leaders = counts && chart.voters > 1 ? topCells(counts) : [];
  const selected = shares ? mine : choice;
  const selCol = selected === null ? -1 : selected % 3;
  const selRow = selected === null ? -1 : Math.floor(selected / 3);
  const mineVotes =
    mine === null ? 0 : Math.max(0, (counts?.[mine] ?? 1) - 1);

  const cell = (index: number) => {
    const label = cellLabel(chart, index);
    const crest = <Crest name={community} icon={chart.icon} size="sm" />;
    if (shares) {
      const share = shares[index] ?? 0;
      const yours = mine === index;
      return (
        <div
          key={index}
          role="img"
          aria-label={`${label}: ${share}%${yours ? ', your pick' : ''}`}
          className={`chart-cell shown${yours ? ' yours' : ''}${leaders.includes(index) ? ' top' : ''}`}
          style={{ '--share': share / 100, '--cell-index': index } as CSSProperties}
        >
          <span className="chart-share">{share}%</span>
          {yours ? crest : null}
        </div>
      );
    }
    return (
      <button
        key={index}
        type="button"
        aria-label={label}
        aria-pressed={choice === index}
        className="chart-cell"
        disabled={busy}
        onClick={() => {
          playTap();
          setChoice(index);
        }}
      >
        {choice === index ? crest : null}
      </button>
    );
  };

  return (
    <div className={shares ? 'card chart' : 'card chart prompt'}>
      <h2 className="card-title">Where does the {community} crowd sit?</h2>
      <p className="sub">No right answer. Your score isn't affected.</p>
      <div className="chart-grid">
        <span />
        {chart.columns.map((column, c) => (
          <span className={c === selCol ? 'chart-column active' : 'chart-column'} key={column}>
            {column}
          </span>
        ))}
        {chart.rows.map((row, r) => (
          <Fragment key={row}>
            <span className={r === selRow ? 'chart-row active' : 'chart-row'}>{row}</span>
            {Array.from({ length: CHART_CELLS / 3 }, (_, c) => cell(r * 3 + c))}
          </Fragment>
        ))}
      </div>
      {error ? <p className="notice">{error}</p> : null}
      {shares ? (
        <div aria-live="polite">
          {mine !== null ? (
            <p className="chart-feedback">
              {mineVotes === 0
                ? `You were first to put r/${community} in ${cellLabel(chart, mine)}.`
                : `You and ${mineVotes} ${mineVotes === 1 ? 'other' : 'others'} put r/${community} in ${cellLabel(chart, mine)}.`}
            </p>
          ) : null}
          <p className="verdict">{chartVerdict(chart)}</p>
        </div>
      ) : (
        <button
          className="btn secondary"
          disabled={choice === null || busy}
          onClick={() => {
            if (choice !== null) {
              onPlace(choice);
            }
          }}
        >
          {choice === null
            ? 'Tap a square'
            : busy
              ? 'Placing...'
              : `Place it in ${cellLabel(chart, choice)}`}
        </button>
      )}
    </div>
  );
};
