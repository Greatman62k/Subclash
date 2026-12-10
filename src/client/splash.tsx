import './stylesheets';
import './touch-active';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import type { SplashState } from '../shared/game';
import {
  BATTLES_PER_DAY,
  CREATOR_USERNAME,
  formatEditionDate,
  earlyNote,
  crowdTeaseLine,
  headlineOf,
  hasShowdown,
  dayForEdition,
  isSupersededEdition,
  liveEditionAt,
} from '../shared/game';
import { fetchSplashState } from './api';
import { badgeHintLine, errorMessage, pitchLiveLine, rankLine, yesterdayLine } from './format';
import { Chase, ChaseMark, Crest, PolicyLinks, StatusEmblem, Wordmark } from './ui';
import { StreakChip, StreakFlame } from './ui/flame';
import { NextClash } from './ui/next-clash';

/** Who made today's game: the community it runs in, the pitcher, the developer. */
const creditLine = (state: SplashState, pitchedBy: string | undefined): string => {
  const parts = [
    state.subreddit ? `A daily clash for r/${state.subreddit}` : 'A daily clash',
  ];
  if (pitchedBy) {
    parts.push(`one battle pitched by u/${pitchedBy}`);
  }
  if (CREATOR_USERNAME) {
    parts.push(`built by u/${CREATOR_USERNAME}`);
  }
  return parts.join(' · ');
};

/** Minimum time between background refreshes of the splash state. */
const REFETCH_MIN_MS = 5 * 60_000;

const Splash = () => {
  const [state, setState] = useState<SplashState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchSplashState()
      .then(setState)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    // Player counts and results are refetched only when the post becomes visible
    // again, and at most once every few minutes, so a feed full of splash posts
    // does not hammer the server. (The countdown ticks itself: see NextClash.)
    let lastFetch = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastFetch < REFETCH_MIN_MS) return;
      lastFetch = Date.now();
      fetchSplashState().then((fresh) => { setState(fresh); setError(null); })
        .catch(() => { /* Preserve the last valid splash state. */ });
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  const retry = () => {
    setError(null);
    fetchSplashState().then((fresh) => { setState(fresh); setError(null); })
      .catch((e: unknown) => setError(errorMessage(e)));
  };

  if (error) {
    return (
      <div className="app splash play">
        <StatusEmblem kind="error" />
        <p className="notice">{error}</p>
        <button className="btn" onClick={retry}>Try again</button>
      </div>
    );
  }
  if (!state) {
    return (
      <div className="app splash play">
        <StatusEmblem kind="loading" />
        <p className="kicker" role="status">Loading the arena...</p>
      </div>
    );
  }

  const mine = state.mine;
  const lead = state.battles[0];
  const fight = mine && mine.fight !== null ? mine.battles[mine.fight] : undefined;
  const shown = fight ?? lead;
  const ownPitch = state.yourPitch !== null ? state.battles[state.yourPitch] : undefined;
  const pitchedBy = state.battles.find((b) => b.author !== undefined)?.author;
  const rank = rankLine(state.xp, mine);
  // An older post must not talk as if it were today's. Its countdown would match
  // the one on today's post, "Today:" and "Yesterday" would be relative to its
  // own day, and the next clash is already up. It says so instead.
  const now = new Date();
  const superseded = isSupersededEdition(state.dayNumber, now);
  const liveEdition = liveEditionAt(now);
  const yesterday = !mine && !state.closed && !superseded ? yesterdayLine(state.yesterday) : null;
  // The hook under the headline: how the crowd split yesterday. A returning
  // player already has their own "Yesterday" line, and two would stack.
  const tease =
    !mine && !superseded && !yesterday && state.last ? crowdTeaseLine(state.last) : null;

  return (
    <div className="app splash play">
      <div className="hero-brand">
        <Wordmark />
        <span className="hero-date">
          #{state.dayNumber} · {formatEditionDate(state.dayNumber)}
        </span>
      </div>
      {rank ? <p className="splash-rank">{rank}</p> : null}
      {yesterday ? <p className="splash-yesterday">{yesterday}</p> : null}
      {shown ? (
        <>
          <div className="arena compact">
            <span className="fighter a static">
              <Crest name={shown.a} icon={shown.iconA} />
              <span className="fighter-name">{shown.a}</span>
            </span>
            <span className="vs" aria-hidden="true">
              VS
            </span>
            <span className="fighter b static">
              <Crest name={shown.b} icon={shown.iconB} />
              <span className="fighter-name">{shown.b}</span>
            </span>
          </div>
          <h1 className="matchup">
            {fight
              ? `Closest fight: ${Math.round(fight.crowdA)}/${Math.round(100 - fight.crowdA)}${earlyNote(fight.players)}`
              : headlineOf(shown)}
          </h1>
        </>
      ) : null}
      {tease ? <p className="tease">{tease}</p> : null}
      <p className="sub">
        {superseded && (mine || state.closed)
          ? `Clash #${liveEdition} is live now. Find it in the feed.`
          : mine
          ? <NextClash />
          : state.closed
          ? 'This edition has closed. Check back for the next daily clash.'
          : `${BATTLES_PER_DAY} battles. Call the winner, then guess the crowd.${hasShowdown(dayForEdition(state.dayNumber)) ? ' The last one is worth double.' : ''}`}
        {!mine && state.players > 0
          ? ` ${state.players} ${state.players === 1 ? 'player is' : 'players are'} in.`
          : ''}
      </p>
      {!mine && !state.closed && !superseded ? <Chase /> : null}
      {!mine && state.streak.atRisk ? (
        <p className="streak-risk">
          <StreakFlame streak={state.streak.count} atRisk />
          <span>{badgeHintLine(state.streak)}</span>
        </p>
      ) : null}
      {mine && !state.streak.atRisk ? (
        <StreakChip streak={state.streak.count} className="splash-chip" />
      ) : null}
      {ownPitch ? (
        <p className="chase pitch-live">
          <ChaseMark kind="pitch" />
          {pitchLiveLine(ownPitch, state.closed)}
        </p>
      ) : null}
      <button
        className="btn"
        disabled={state.closed && !mine}
        onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
      >
        {mine
          ? `${mine.total}/${mine.maxTotal}. See your results`
          : state.closed ? 'Edition closed' : 'Start'}
      </button>
      <p className="credit">{creditLine(state, pitchedBy)}</p>
      <PolicyLinks />
    </div>
  );
};

const rootElement =
  document.getElementById('root') ??
  document.body.appendChild(document.createElement('div'));

createRoot(rootElement).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
