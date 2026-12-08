import type { BattleResult, WarEntry } from '../shared/game';
import { CALL_POINTS, CROWD_POINTS, earlyNote } from '../shared/game';
import { Crest } from './ui';
import { fitName, fitPair, namesFitOneLine, noteLines } from './chart-layout';
import { useChartWidth } from './use-chart-width';

// Real charts, drawn from the numbers the game already has. Plain SVG and CSS:
// no chart library, nothing to load, and every chart is labelled for screen
// readers with the same facts it draws.

/** One normal battle's maximum; the Showdown's is double, and the scale grows to fit it. */
const BASE_MAX = CALL_POINTS + CROWD_POINTS;

const pct = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

type BattlesProps = { battles: BattleResult[] };

/**
 * Where the points came from: one stacked bar per battle, the winner call
 * (up to 40) then the crowd read (up to 60), on a shared scale. The Showdown pays double.
 */
export const ScoreChart = ({ battles }: BattlesProps) => {
  const [ref, W, measure] = useChartWidth();
  const barX = 8;
  const barW = W - barX - 30;
  // One line per battle ("a v b") when every pair fits at this width, else the
  // two names stacked. The chart is drawn at the width it is shown at, so the
  // labels stay the size the CSS gives them.
  const oneLine = battles.every((b) => namesFitOneLine(b.a, b.b, W - 4, measure));
  const nameH = oneLine ? 12 : 27;
  const barY = nameH + 6;
  const rowH = barY + 18 + 12;
  const top = 26;
  const H = top + battles.length * rowH + 14;
  const pointsMax = Math.max(BASE_MAX, ...battles.map((b) => b.max));
  const scale = (points: number): number => (points / pointsMax) * barW;
  const label = `Points per battle. ${battles
    .map(
      (b) =>
        `${b.a} versus ${b.b}: ${b.callPoints} for the winner call, ${b.crowdPoints} for the crowd read, ${b.points} in all`
    )
    .join('. ')}.`;

  return (
    <svg
      ref={ref}
      className="viz-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
    >
      <g className="viz-legend">
        <rect x={barX} y={3} width={10} height={10} rx={2} className="viz-call" />
        <text x={barX + 15} y={13}>
          Winner call
        </text>
        <rect
          x={barX + 100}
          y={3}
          width={10}
          height={10}
          rx={2}
          className="viz-crowd"
        />
        <text x={barX + 115} y={13}>
          Crowd read
        </text>
      </g>
      {[...new Set([0, CALL_POINTS, BASE_MAX, pointsMax])].map((tick) => (
        <g key={tick}>
          {/* Only beside the bars, so a line never runs through a name. */}
          {battles.map((b, i) => (
            <line
              key={`${i}-${b.a}-${b.b}`}
              x1={barX + scale(tick)}
              x2={barX + scale(tick)}
              y1={top + i * rowH + barY - 3}
              y2={top + i * rowH + barY + 21}
              className="viz-grid"
            />
          ))}
          <text
            x={barX + scale(tick)}
            y={H - 2}
            textAnchor="middle"
            className="viz-tick"
          >
            {tick}
          </text>
        </g>
      ))}
      {battles.map((b, i) => {
        const y = top + i * rowH;
        return (
          <g key={`${i}-${b.a}-${b.b}`}>
            {oneLine ? (
              <text x={0} y={y + 12} className="viz-name">
                {b.a}
                <tspan className="viz-vs">{` v ${b.b}`}</tspan>
              </text>
            ) : (
              <>
                <text x={0} y={y + 12} className="viz-name">
                  {fitName(b.a, W, measure)}
                </text>
                <text x={0} y={y + 27}>
                  {`v ${fitName(b.b, W - 16, measure)}`}
                </text>
              </>
            )}
            <rect
              x={barX}
              y={y + barY}
              width={scale(b.callPoints)}
              height={18}
              rx={3}
              className="viz-call viz-grow"
            />
            <rect
              x={barX + scale(b.callPoints)}
              y={y + barY}
              width={scale(b.crowdPoints)}
              height={18}
              rx={3}
              className="viz-crowd viz-grow"
            />
            <text
              x={W}
              y={y + barY + 14}
              textAnchor="end"
              className="viz-value"
            >
              {b.points}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

/**
 * How well you read the room. For each battle a tug-of-war scale from 0 to
 * 100 percent backing community A: the crowd's split as a filled dot, your
 * guess as a ring, and the gap between them as the line you lost points on.
 */
export const CrowdReadChart = ({ battles }: BattlesProps) => {
  const [ref, W, measure] = useChartWidth();
  // Text sits on the chart's left and right edges, like the score chart's; the
  // track is inset so the dot and ring (radius 6, 2 stroke) are not clipped.
  const x0 = 9;
  const span = W - 2 * x0;
  const noteOf = (b: BattleResult): string[] => {
    const crowd = pct(b.crowdA);
    const guess = pct(b.guessA);
    return noteLines(
      [
        `crowd ${crowd}%${earlyNote(b.players)}`,
        `you ${guess}%`,
        `off by ${Math.abs(crowd - guess)}`,
      ],
      W,
      measure
    );
  };
  const notes = battles.map(noteOf);
  const names = battles.map((b) => fitPair(b.a, b.b, W, measure));
  // Notes that do not fit on one line run to two or three, and every row
  // grows to the tallest so the rows stay evenly spaced.
  const noteRows = Math.max(1, ...notes.map((n) => n.length));
  const rowH = 56 + noteRows * 15;
  const H = battles.length * rowH + 4;
  const at = (percent: number): number => x0 + (pct(percent) / 100) * span;
  const label = `Your guess against the crowd. ${battles
    .map((b) => {
      const crowd = pct(b.crowdA);
      return `${b.a} versus ${b.b}: the crowd backed ${b.a} ${crowd} percent${earlyNote(b.players)}, you guessed ${pct(b.guessA)}, off by ${Math.abs(crowd - pct(b.guessA))} points`;
    })
    .join('. ')}.`;

  return (
    <svg
      ref={ref}
      className="viz-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
    >
      {battles.map((b, i) => {
        const y = i * rowH;
        const mid = y + 32;
        const crowd = pct(b.crowdA);
        const guess = pct(b.guessA);
        return (
          <g key={`${i}-${b.a}-${b.b}`}>
            <text x={0} y={y + 12} className="viz-name viz-a">
              {names[i]?.[0]}
            </text>
            <text
              x={W}
              y={y + 12}
              textAnchor="end"
              className="viz-name viz-b"
            >
              {names[i]?.[1]}
            </text>
            <line
              x1={x0}
              x2={W - x0}
              y1={mid}
              y2={mid}
              className="viz-track"
            />
            <line
              x1={at(50)}
              x2={at(50)}
              y1={mid - 8}
              y2={mid + 8}
              className="viz-grid"
            />
            <line
              x1={at(guess)}
              x2={at(crowd)}
              y1={mid}
              y2={mid}
              className="viz-gap"
            />
            <circle
              cx={at(crowd)}
              cy={mid}
              r={6}
              className="viz-dot viz-fade"
            />
            <circle
              cx={at(guess)}
              cy={mid}
              r={6}
              className="viz-ring viz-fade"
            />
            {(notes[i] ?? []).map((line, n) => (
              <text
                key={line}
                x={0}
                y={y + 54 + n * 15}
                className="viz-note"
              >
                {line}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
};

/** A small key for the crowd read chart. */
export const CrowdReadKey = () => (
  <p className="viz-key">
    <span className="viz-key-dot" aria-hidden="true" /> the crowd
    <span className="viz-key-ring" aria-hidden="true" /> your guess
  </p>
);

type StandingsProps = { war: WarEntry[] };

/**
 * All-time record as a diverging bar chart: losses reach left, wins reach
 * right, on one shared scale so communities compare at a glance.
 */
export const StandingsChart = ({ war }: StandingsProps) => {
  const peak = Math.max(1, ...war.map((w) => Math.max(w.wins, w.losses)));
  return (
    <ol className="war-list viz-war" aria-label="All-time wins and losses">
      {war.map((w) => (
        <li key={w.name}>
          <Crest name={w.name} icon={w.icon} size="sm" />
          <span className="war-name">{w.name}</span>
          <span
            className="viz-diverge"
            role="img"
            aria-label={`${w.wins} wins, ${w.losses} losses`}
          >
            <span className="viz-half viz-half-l">
              <span
                className="viz-loss"
                style={{ width: `${(w.losses / peak) * 100}%` }}
              />
            </span>
            <span className="viz-half viz-half-r">
              <span
                className="viz-win"
                style={{ width: `${(w.wins / peak) * 100}%` }}
              />
            </span>
          </span>
          <span className="war-record">
            {w.wins}-{w.losses}
          </span>
        </li>
      ))}
    </ol>
  );
};
