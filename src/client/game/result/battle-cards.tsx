import type { MyResult } from '../../../shared/game';
import { nameOf, questionOf } from '../../../shared/game';
import { VerdictChip } from '../../reveal';
import { Crest, Evidence, Split, StatDuel } from '../../ui';
import { battleCardId } from './jump';

/** "The numbers": one card per battle with the real stats and the crowd split. */
export const BattleCards = ({ mine, yourPitch }: { mine: MyResult; yourPitch: number | null }) => (
  <section className="numbers" aria-label="The numbers, battle by battle">
    <p className="section-hint">winners are locked when the post goes up</p>
    {mine.battles.map((r, i) => {
      const backed = nameOf(r, r.pick);
      return (
        <article
          id={battleCardId(i)}
          tabIndex={-1}
          className={
            i === mine.fight ? 'card battle fight' : 'card battle'
          }
          key={`${i}-${r.a}-${r.b}`}
        >
          {r.showdown ? <p className="tag showdown-tag">Showdown · double points</p> : null}
          {r.upset ? (
            <p className="tag">The crowd got this one wrong</p>
          ) : i === mine.fight ? (
            <p className="tag">Closest fight today</p>
          ) : null}
          <h3 className="card-title battle-title">
            <Crest name={r.a} icon={r.iconA} size="sm" /> {r.a}
            <span className="vs-inline">vs</span>
            <Crest name={r.b} icon={r.iconB} size="sm" /> {r.b}
          </h3>
          {r.author ? (
            <p className="byline">{i === yourPitch ? 'your pitch' : `pitched by u/${r.author}`}</p>
          ) : null}
          <p className="sub">{questionOf(r)}</p>
          <VerdictChip result={r} />
          <StatDuel result={r} />
          <p className="verdict">
            {r.winner === 'draw'
              ? 'Dead heat, so everyone gets the call.'
              : r.correct
                ? `You backed ${backed} and called it.`
                : `You backed ${backed}. ${nameOf(r, r.winner)} took it.`}
          </p>
          <Split result={r} />
          <p className="take-score">
            <strong>+{r.points}</strong> · {r.callPoints} for the call,{' '}
            {r.crowdPoints} for reading the crowd
          </p>
          {r.topA || r.topB || r.lore || r.kind === 'trending' ? (
            <details className="more">
              <summary>Top posts and background</summary>
              <div className="more-body">
                {r.lore ? <p className="lore small">{r.lore}</p> : null}
                {r.kind === 'trending' && !r.author ? (
                  <p className="byline">
                    face-off of the day, picked from what's popular today
                  </p>
                ) : null}
                <div className="evidence-row">
                  <Evidence name={r.a} post={r.topA} />
                  <Evidence name={r.b} post={r.topB} />
                  {r.metric === 'buzz' ? (
                    <p className="sub evidence-note">The battle total adds comments across each community's 10 top posts. These are example posts, not the whole total.</p>
                  ) : null}
                </div>
              </div>
            </details>
          ) : null}
        </article>
      );
    })}
  </section>
);
