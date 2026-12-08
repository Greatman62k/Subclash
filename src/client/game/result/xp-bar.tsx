import { useEffect } from 'react';
import type { GameState, MyResult } from '../../../shared/game';
import { isPerfectDay, rankFor, xpForDay } from '../../../shared/game';
import { buzz } from '../../haptics';
import { prefersReducedMotion } from '../../motion';
import { playSound } from '../../sound';
import { Confetti } from '../../ui/celebrate';
import { Mascot } from '../../ui/mascot';
import { moodForDay, type MascotMood } from '../../ui/mascot-mood';
import { useXpFill } from './use-xp-fill';

type XpBarProps = {
  state: GameState;
  mine: MyResult;
  /** True only right after the player finished the reveal; later visits stay quiet. */
  celebrate: boolean;
};

type MeterProps = {
  /** How the mascot feels about the day's score. */
  mood: MascotMood;
  banked: number;
  counted: boolean;
  gain: number;
  celebrate: boolean;
};

const Meter = ({ mood, banked, counted, gain, celebrate }: MeterProps) => {
  // Once the edition is banked the number is final: show it, add nothing.
  const before = banked;
  const after = counted ? banked : banked + gain;
  const startLevel = rankFor(before).level;
  const shown = useXpFill(before, after);
  const rank = rankFor(shown);
  const final = rankFor(after);
  const rankedUp = rank.level > startLevel;
  // A rank-up is a celebration whatever the score was.
  const feeling = celebrate && rankedUp ? 'hype' : mood;

  // One flourish for each level the fill crosses, only for a player who just played.
  useEffect(() => {
    if (!celebrate || rank.level <= startLevel) {
      return;
    }
    playSound('great');
    buzz([30, 50, 30]);
  }, [celebrate, rank.level, startLevel]);

  const summary = [
    `Rank ${final.level}, ${final.name}.`,
    final.max ? 'Top rank.' : `${final.toNext} XP to next rank.`,
    counted ? '' : `${gain} XP earned today.`,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      className={['xp', counted ? '' : 'earning', rankedUp ? 'ranked-up' : '']
        .filter(Boolean)
        .join(' ')}
      role="img"
      aria-label={summary}
    >
      {celebrate && rankedUp && !prefersReducedMotion() ? (
        <Confetti key={rank.level} />
      ) : null}
      <Mascot className="xp-mascot" mood={feeling} size={52} crowned={feeling === 'hype'} />
      <div className="xp-head" aria-hidden="true">
        <span className="xp-badge" key={rank.level}>
          {rank.level}
        </span>
        <div className="xp-title">
          <span className="xp-kicker">Rank {rank.level}</span>
          <strong className="xp-name">{rank.name}</strong>
        </div>
        {counted ? null : <span className="xp-gain">+{gain} XP</span>}
      </div>
      <div className="xp-track" aria-hidden="true">
        <span
          className="xp-fill"
          style={{ width: `${Math.round(rank.frac * 100)}%` }}
        />
      </div>
      <p className="xp-next" aria-hidden="true">
        {rank.max ? 'Top rank reached' : `${rank.toNext} XP to next rank`}
      </p>
      {rankedUp ? (
        <p className="xp-rankup" key={rank.level} aria-hidden="true">
          Rank up! <strong>{rank.name}</strong>
        </p>
      ) : null}
    </section>
  );
};

/**
 * The XP bar under the score: today's XP fills it, and crossing a level
 * rolls the bar over with a rank-up. XP comes from the day's points, the
 * streak and a perfect day (see shared/rank.ts).
 */
export const XpBar = ({ state, mine, celebrate }: XpBarProps) => {
  if (!state.xp) {
    return null;
  }
  const gain = xpForDay({
    total: mine.total,
    streak: mine.streak,
    perfect: isPerfectDay(mine),
  });
  return (
    <Meter
      mood={moodForDay(mine.total, mine.maxTotal)}
      banked={state.xp.banked}
      counted={state.xp.counted}
      gain={gain}
      celebrate={celebrate}
    />
  );
};
