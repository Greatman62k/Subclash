import { mock } from 'node:test';
import { runWithContext } from '@devvit/web/server';
import { BATTLES_PER_DAY, gameDayFor } from '../shared/game';
import type { Pick } from '../shared/game';
import { aggregateFromPlays } from './aggregate-utils';
import type { BattleDef } from './content';
import { finalizePost } from './core/finalize';
import {
  aggKey,
  aggVersionKey,
  appCreatedPostKey,
  battlesKey,
  chartCountsKey,
  chartVotersKey,
  closedKey,
  commentedKey,
  dayKey,
  pitchedKey,
  postDeletedKey,
  postForDayKey,
  promptCommentKey,
  resultsKey,
  streakKey,
  testPostKey,
  testStreakKey,
} from './core/hive/keys';
import { makeBattle } from './core/reddit-data/battle';
import type { Fighter } from './core/reddit-data';
import { recordWar } from './core/war';
import type { FakeRedis } from './fake-redis';
import { game } from './routes/game';

/**
 * Fixtures for tests that drive the real route handlers and `buildState`
 * against the fake Redis. Everything here goes through the public key helpers
 * and the app's own writers, so a seeded edition looks exactly like one the
 * running app produced.
 */

/** The frozen "now": 16:00 UTC on 2026-12-08, two hours after day 4's post goes up. */
export const NOW = new Date('2026-12-08T16:00:00Z');
export const TODAY = gameDayFor(NOW);
export const SUBREDDIT = 'subclash_test';

/** Freezes `Date` so the day, the streak and every expiry are the same on every run. */
export const freezeTime = (): void => {
  mock.timers.enable({ apis: ['Date'], now: NOW.getTime() });
};
export const unfreezeTime = (): void => {
  mock.timers.reset();
};

const fighter = (name: string, subscribers: number, topScore: number): Fighter => ({
  name,
  id: undefined,
  subscribers,
  window: 'week',
  posts: [],
  top: { title: `Top post of ${name}`, score: topScore, comments: 12, url: `https://www.reddit.com/r/${name}/top` },
});

/**
 * Three battles with known winners: two curated rivalries (so the day has an
 * alignment chart) and one front-page face-off. `salt` changes the names, so
 * two editions never share a community.
 */
export const makeBattles = (salt = ''): BattleDef[] => {
  const specs: Array<{ a: string; b: string; subsA: number; subsB: number; kind: 'rivalry' | 'trending' }> = [
    { a: `cats${salt}`, b: `dogs${salt}`, subsA: 9_000_000, subsB: 4_000_000, kind: 'rivalry' }, // A wins
    { a: `tea${salt}`, b: `coffee${salt}`, subsA: 1_000_000, subsB: 3_000_000, kind: 'rivalry' }, // B wins
    { a: `hot${salt}`, b: `cold${salt}`, subsA: 2_000_000, subsB: 1_500_000, kind: 'trending' }, // A wins
  ];
  return specs.slice(0, BATTLES_PER_DAY).map((spec, i) => {
    const battle = makeBattle(
      fighter(spec.a, spec.subsA, 500 + i),
      fighter(spec.b, spec.subsB, 400 + i),
      { a: spec.a, b: spec.b, metric: 'size', seed: 40 + i * 10 }
    );
    if (!battle) throw new Error('fixture battle could not be built');
    return { ...battle, kind: spec.kind };
  });
};

/** The same day with the last battle replaced by a pitch from `author`. */
export const makeBattlesWithPitch = (author: string, salt = ''): BattleDef[] => {
  const battles = makeBattles(salt);
  const last = battles[BATTLES_PER_DAY - 1];
  if (!last) throw new Error('no battle to replace');
  battles[BATTLES_PER_DAY - 1] = { ...last, kind: 'pitch', author, pitchCommentId: `t1_pitch${salt}` };
  return battles;
};

/** Picks for a player: `pattern` is one letter per battle, e.g. 'ABA'. */
export const picksFor = (pattern: string, guess = 50): Pick[] =>
  Array.from({ length: BATTLES_PER_DAY }, (_, i) => ({
    side: pattern[i] === 'B' ? 'B' : 'A',
    guessA: guess + i * 5,
  }));

export type PlayerSeed = { username: string; picks: Pick[]; streak?: number };

/** `count` players with varied picks, named p00, p01, ...: enough to have a crowd and a standing. */
export const crowd = (count: number): PlayerSeed[] => {
  const patterns = ['AAA', 'AAB', 'ABA', 'ABB', 'BAA', 'BAB', 'BBA', 'BBB'];
  return Array.from({ length: count }, (_, i) => ({
    username: `p${String(i).padStart(2, '0')}`,
    picks: picksFor(patterns[i % patterns.length] ?? 'AAA', 30 + ((i * 7) % 50)),
    streak: 1 + (i % 4),
  }));
};

export type EditionSeed = {
  postId: string;
  day: number;
  battles?: BattleDef[];
  players?: PlayerSeed[];
  /** A moderator test edition: no lifetime records, no XP. */
  test?: boolean;
  /** Close it and score every player with the app's own finalizer, as the scheduler does. */
  finalized?: boolean;
  /** Write only the closed marker, as a close that has not been finalized yet. */
  closedOnly?: boolean;
  /** Mark it deleted, as the deletion trigger does (the rest of its data is left in place). */
  deleted?: boolean;
  /** Squares already placed on the day's chart, by player. */
  chartVotes?: Record<string, number>;
  /** The pinned result thread, needed for the comment route. */
  promptCommentId?: string;
  /** Leave this edition out of the all-time war. */
  skipWar?: boolean;
};

/**
 * Writes one edition into the fake Redis the way the app leaves it: the day,
 * the battle snapshot, the plays with their crowd aggregate and streaks, the
 * day-to-post index, the war record and, when asked, the finalized state.
 */
export const seedEdition = async (fake: FakeRedis, seed: EditionSeed): Promise<BattleDef[]> => {
  const { postId, day } = seed;
  const battles = seed.battles ?? makeBattles();
  const { ops } = fake;
  ops.set(appCreatedPostKey(postId), '1');
  ops.set(dayKey(postId), String(day));
  ops.set(battlesKey(postId), JSON.stringify(battles));
  if (seed.test) ops.set(testPostKey(postId), '1');
  else ops.hSet(postForDayKey(day), { id: postId });

  const plays: Record<string, string> = {};
  for (const player of seed.players ?? []) {
    const streak = player.streak ?? 1;
    plays[player.username] = JSON.stringify({ picks: player.picks, streak });
    ops.hSet(seed.test ? testStreakKey(postId, player.username) : streakKey(player.username), {
      last: String(day),
      count: String(streak),
    });
  }
  if (Object.keys(plays).length > 0) ops.hSet(resultsKey(postId), plays);
  // The aggregate and its version marker, as they stand once the first play or read has migrated them.
  const counts = aggregateFromPlays(Object.values(plays));
  ops.hSet(aggKey(postId), Object.fromEntries(Object.entries(counts).map(([name, value]) => [name, String(value)])));
  ops.set(aggVersionKey(postId), '2');

  for (const [username, cell] of Object.entries(seed.chartVotes ?? {})) {
    ops.hSet(chartVotersKey(postId), { [username]: String(cell) });
    ops.hIncrBy(chartCountsKey(postId), `c${cell}`, 1);
  }
  if (seed.promptCommentId) ops.set(promptCommentKey(postId), seed.promptCommentId);

  if (!seed.test && !seed.skipWar) await recordWar(postId, battles);
  if (seed.finalized) {
    const status = await finalizePost(postId, day);
    if (status !== 'finalized') throw new Error(`fixture edition ${postId} did not finalize: ${status}`);
  } else if (seed.closedOnly) {
    ops.set(closedKey(postId), String(day));
  }
  if (seed.deleted) ops.set(postDeletedKey(postId), '1');
  return battles;
};

/** Marks a player's comment/pitch marker, for states that depend on them. */
export const setMarker = (fake: FakeRedis, kind: 'comment' | 'pitch', postId: string, username: string, value: string): void => {
  fake.ops.hSet(kind === 'comment' ? commentedKey(postId) : pitchedKey(postId), { [username]: value });
};

type RequestContext = Parameters<typeof runWithContext>[0];

/** What the platform puts in the request context for one viewer of one post. */
export const requestContext = (postId: string | undefined, username: string | undefined): RequestContext =>
  ({
    postId,
    username,
    userId: username ? `t2_${username}` : undefined,
    subredditName: SUBREDDIT,
    subredditId: 't5_subclash',
    appSlug: 'subclash',
    metadata: {},
  }) as unknown as RequestContext;

/** Runs `run` as `username` (undefined is a logged-out viewer) looking at `postId` (undefined is no post). */
export const asViewer = <T>(postId: string | undefined, username: string | undefined, run: () => Promise<T>): Promise<T> =>
  runWithContext(requestContext(postId, username), run);

export type RouteReply = { status: number; body: unknown };

/** Calls a game API route through the real Hono app, as `username` on `postId`. */
export const callRoute = (
  postId: string | undefined,
  username: string | undefined,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown
): Promise<RouteReply> =>
  asViewer(postId, username, async () => {
    const response = await game.request(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
    return { status: response.status, body: await response.json() };
  });

/** Silences the app's own console output while `run` executes (state, summary and play log on every call). */
export const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  const { log, warn, error } = console;
  console.log = () => undefined;
  console.warn = () => undefined;
  console.error = () => undefined;
  try {
    return await run();
  } finally {
    console.log = log;
    console.warn = warn;
    console.error = error;
  }
};
