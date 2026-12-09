import { useState } from 'react';
import { navigateTo } from '@devvit/web/client';
import type { GameState } from '../../shared/game';
import { placeChart } from '../api';
import { errorMessage, pitchLiveLine } from '../format';
import { AlignmentChart, ChaseMark } from '../ui';
import { playNope, playSound } from '../sound';
import { Fold } from './fold';
import { Badges } from './result/badges';
import { BattleCards } from './result/battle-cards';
import { DayCharts } from './result/day-charts';
import { Hero } from './result/hero';
import { JoinBanner } from './result/join-banner';
import { NUMBERS_FOLD_ID } from './result/jump';
import { PitchCard } from './result/pitch-card';
import { PostResult } from './result/post-result';
import { Progress } from './result/progress';
import { SharePitch } from './result/share-pitch';
import { Standings } from './result/standings';
import { Takes } from './result/takes';
import { XpBar } from './result/xp-bar';

type ResultProps = {
  state: GameState;
  onState: (state: GameState) => void;
  /** True right after the reveal, so a rank-up gets its celebration only once. */
  justPlayed?: boolean;
  /** Opens "How to play", the guided first battle. Without it the button is not shown. */
  onPractice?: () => void;
};

/**
 * The result screen: the score card up front, then the actions that matter
 * (alignment chart, post, what people are saying, subscribe), then everything else folded under "More".
 */
export const Result = ({ state, onState, justPlayed = false, onPractice }: ResultProps) => {
  const mine = state.mine;
  const [placing, setPlacing] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  if (!mine) {
    return null;
  }
  const ownPitch = state.yourPitch !== null ? state.battles[state.yourPitch] : undefined;
  const canPost = !state.closed && !state.test;
  const place = (cell: number) => {
    setPlacing(true);
    setChartError(null);
    placeChart({ cell })
      .then((next) => {
        playSound('confirm');
        onState(next);
      })
      .catch((e: unknown) => {
        playNope();
        setChartError(errorMessage(e));
      })
      .finally(() => setPlacing(false));
  };

  return (
    <section className="screen results">
      {state.test ? <p className="notice">Moderator test edition. Plays here do not affect live records.</p> : null}
      {state.closed ? <p className="sub">Final result · this edition is archived.</p> : null}
      <Hero state={state} mine={mine} justPlayed={justPlayed} />
      {ownPitch ? (
        <p className="chase pitch-live">
          <ChaseMark kind="pitch" />
          {pitchLiveLine(ownPitch, state.closed)}
        </p>
      ) : null}
      <XpBar state={state} mine={mine} celebrate={justPlayed} />

      {state.chart ? (
        <div className="chart-lead">
          <AlignmentChart
            chart={state.chart}
            busy={placing || state.closed}
            error={chartError}
            onPlace={place}
          />
        </div>
      ) : null}

      {canPost ? <PostResult state={state} mine={mine} onState={onState} /> : null}

      {/* Other players' takes are the conversation, so they sit right under the post button. */}
      <Takes takes={state.takes} />

      <PitchCard state={state} canPost={canPost} onState={onState} />

      {state.subreddit ? <JoinBanner subreddit={state.subreddit} /> : null}

      {/* The recap is the reason to come back, so it sits one tap away, not inside More. */}
      <Fold id={NUMBERS_FOLD_ID} title="The numbers" hint="battle by battle: stats, crowd split, top posts">
        <BattleCards mine={mine} yourPitch={state.yourPitch} />
      </Fold>

      <Fold title="More" hint="share card, charts, standings, how to play">
        <SharePitch state={state} mine={mine} />
        <Progress state={state} mine={mine} />
        <DayCharts mine={mine} />

        {state.subreddit ? (
          <button
            className="btn ghost"
            onClick={() => navigateTo(`https://www.reddit.com/r/${state.subreddit}/`)}
          >
            Visit r/{state.subreddit}
          </button>
        ) : null}

        <Standings war={state.war} last={state.last} />
        <Badges streak={mine.streak} />

        {/* The way back to the guide for anyone who skipped it, or wants it again. */}
        {onPractice && state.battles.length > 0 ? (
          <button className="btn ghost" type="button" onClick={onPractice}>
            How to play
          </button>
        ) : null}
      </Fold>
    </section>
  );
};
