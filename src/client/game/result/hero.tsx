import { useEffect, useRef, type CSSProperties } from 'react';
import type { GameState, MyResult } from '../../../shared/game';
import { formatEditionDate, nameOf, titlesFor } from '../../../shared/game';
import { prefersReducedMotion, useCountUp } from '../../motion';
import { playSound } from '../../sound';
import { useCountTicks } from '../../use-count-ticks';
import { ArenaBolt, ArenaDefs, Medal, ScoreRing, Wordmark } from '../../ui';
import { StreakChip } from '../../ui/flame';
import { beatLine } from '../../format';
import { jumpToBattle } from './jump';

type HeroProps = {
  state: GameState;
  mine: MyResult;
  /** True right after the reveal: the total ticks up as it counts. Reopening the post stays quiet. */
  justPlayed?: boolean;
};

/** The score card: arena header, the total in a ring, one medal per battle. */
export const Hero = ({ state, mine, justPlayed = false }: HeroProps) => {
  const displayedTotal = useCountUp(mine.total, 700);
  useCountTicks(displayedTotal, mine.total, justPlayed && !prefersReducedMotion());
  // When the total finishes counting, it lands with a sting sized to the day:
  // 80% or more of the maximum is a Bullseye-grade cheer, half is a Called-it,
  // anything less a plain confirm. Only right after playing, and only once.
  const landed = useRef(false);
  useEffect(() => {
    if (!justPlayed || landed.current || displayedTotal !== mine.total) {
      return;
    }
    landed.current = true;
    const share = mine.maxTotal > 0 ? mine.total / mine.maxTotal : 0;
    playSound(share >= 0.8 ? 'great' : share >= 0.5 ? 'good' : 'confirm');
  }, [justPlayed, displayedTotal, mine.total, mine.maxTotal]);
  // Worked out from today's results every time, so a reopened post shows the
  // same plaque and nothing about it is stored.
  const titles = titlesFor(mine);
  return (
    <>
      <ArenaDefs />
      <div className="arena-head">
        <div className="hero-brand">
          <Wordmark />
          <span className="hero-date">
            #{state.dayNumber} · {formatEditionDate(state.dayNumber)}
          </span>
        </div>
        <ArenaBolt />
      </div>
      <div className="scorepanel">
        <div className="score-row">
          <ScoreRing shown={displayedTotal} total={mine.total} max={mine.maxTotal} />
          <ol className="medals" aria-label="Points per battle">
            {mine.battles.map((r, i) => {
              const outcome =
                r.winner === 'draw'
                  ? 'Draw'
                  : r.correct
                    ? 'Called it'
                    : `${nameOf(r, r.winner)} won`;
              return (
                <li key={`${i}-${r.a}-${r.b}`}>
                  <button
                    type="button"
                    className="medal-btn"
                    aria-label={`${r.a} vs ${r.b}${r.showdown ? ' (Showdown, double points)' : ''}: ${outcome}, ${r.points} points. Show this battle's recap.`}
                    onClick={() => jumpToBattle(i)}
                  >
                    <Medal points={r.points} max={r.max} showdown={r.showdown} label={`${r.a} vs ${r.b}`} decorative />
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        {titles.length > 0 ? (
          <ul
            className={`titles${justPlayed ? ' fresh' : ''}`}
            aria-label="Titles earned today"
          >
            {titles.map((t, i) => (
              <li
                key={t.id}
                className={`title-plaque ${t.id}`}
                style={{ '--i': i } as CSSProperties}
              >
                <strong>{t.name}</strong>
                <span>{t.why}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <StreakChip streak={mine.streak} ignite={justPlayed} />
        {state.closed && beatLine(state.beat) ? (
          <p className="beat-line">{beatLine(state.beat)}</p>
        ) : null}
        {!state.closed ? (
          <p className="early-total">
            Crowd points can still shift until the edition closes. Then you will see how you rank.
          </p>
        ) : null}
      </div>
    </>
  );
};
