import { infoFor, parseMetricId, windowOfMetric, winnerFor } from '../../../shared/game';
import type { Window } from '../../../shared/game';
import type { Matchup, BattleDef, CommunityPitch } from '../../content';
import { PITCH_LORE } from '../../pairing';
import { MAX_RANKED_PITCHES } from '../../pitch-select';
import { loadFighter, statFor } from './fighter';
import type { Fighter } from './fighter';

/**
 * Two read communities, one stat, one battle. A size battle falls back to
 * top-post Reddit scores when member counts are missing for either side.
 *
 * Null also when the two numbers are equal (a 0 to 0 is the usual case). A
 * battle with no winner is not a game, so one is never built: the pitch is
 * dropped and the next candidate steps in. A draw can still be read from a post
 * stored before this, and scoreCall and finalize still pay it.
 */
export const makeBattle = (
  fa: Fighter,
  fb: Fighter,
  matchup: Matchup,
  preserveMetric = false
): BattleDef | null => {
  let metric = matchup.metric;
  if (statFor(fa, metric) === null || statFor(fb, metric) === null) {
    if (preserveMetric) return null;
    metric = 'topScore';
  }
  const statA = statFor(fa, metric);
  const statB = statFor(fb, metric);
  if (statA === null || statB === null) {
    return null;
  }
  const judge = parseMetricId(metric);
  const info = infoFor(metric);
  if (!judge || !info) {
    return null;
  }
  const winner = winnerFor(judge, statA, statB);
  if (winner === 'draw') {
    return null;
  }
  return {
    a: fa.name,
    b: fb.name,
    metric,
    seed: matchup.seed,
    statA,
    statB,
    question: info.question,
    unit: info.unit,
    winner,
    topA: fa.top,
    topB: fb.top,
    ...(fa.icon ? { iconA: fa.icon } : {}),
    ...(fb.icon ? { iconB: fb.icon } : {}),
  };
};

/**
 * Turns a matchup into a battle with real numbers. A pitch (it has an author)
 * is credited to the community member who suggested it; anything else is a
 * curated rivalry and keeps its lore.
 */
export const resolvePairing = async (
  matchup: Matchup,
  author?: string,
  loader: (name: string, window?: Window) => Promise<Fighter | null> = loadFighter
): Promise<BattleDef | null> => {
  const window = windowOfMetric(matchup.metric);
  const [fa, fb] = await Promise.all([
    loader(matchup.a, window),
    loader(matchup.b, window),
  ]);
  if (!fa || !fb) {
    return null;
  }
  const battle = makeBattle(fa, fb, matchup, author !== undefined);
  if (!battle) {
    return null;
  }
  if (author !== undefined) {
    battle.author = author;
    battle.kind = 'pitch';
    battle.lore = PITCH_LORE;
    // Pitched communities are not curated, so no post titles from them are shown.
    battle.topA = null;
    battle.topB = null;
  } else {
    battle.kind = 'rivalry';
    if (matchup.lore !== undefined) {
      battle.lore = matchup.lore;
    }
  }
  return battle;
};

/**
 * Tries the ranked pitches in order and returns the first that becomes a
 * battle, with how many it tried. A pitch can fail to resolve (a community is
 * private or renamed, a window is too quiet, or the two numbers tie), and the
 * next one then gets the slot. Attempts are capped because every one can read
 * two communities out of the build's fighter budget.
 */
export const resolveRankedPitch = async (
  pitches: readonly CommunityPitch[],
  loader: (name: string, window?: Window) => Promise<Fighter | null> = loadFighter,
  maxAttempts: number = MAX_RANKED_PITCHES
): Promise<{ battle: BattleDef | null; attempts: number }> => {
  let attempts = 0;
  for (const community of pitches.slice(0, maxAttempts)) {
    attempts += 1;
    const battle = await resolvePairing(
      {
        a: community.a,
        b: community.b,
        metric: community.metric,
        // A neutral seed: nobody knows how the crowd splits on a fresh pitch.
        seed: 50,
      },
      community.author,
      loader
    );
    if (battle) {
      battle.pitchCommentId = community.commentId;
      battle.pitchSourcePostId = community.sourcePostId;
      return { battle, attempts };
    }
  }
  return { battle: null, attempts };
};
