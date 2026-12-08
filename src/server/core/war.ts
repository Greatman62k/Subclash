import { redis } from '@devvit/web/server';
import type { WarEntry } from '../../shared/game';
import type { BattleDef } from '../content';
import { accumulateWarResults } from './war-utils';
import { postDeletedKey, warRecordedKey } from './hive';

// The all-time Community War: every battle that resolves adds a win for the
// community that came out ahead on the real stat and a loss for the other.
// Keys are lowercase names; `war:names` remembers how Reddit spells each one.

const WINS = 'war:wins';
const LOSSES = 'war:losses';
const NAMES = 'war:names';
const ICONS = 'war:icons';
const TOP_CACHE = 'war:top:v1';
const TOP_CACHE_SECONDS = 60;

const int = (raw: string | undefined): number => parseInt(raw ?? '0', 10) || 0;

/**
 * Records the results of a freshly created post exactly once.
 *
 * The all-time totals are shared by every post, so this adds to them with
 * atomic `hIncrBy` instead of reading and rewriting them, and WATCHes only this
 * post's own marker and its deleted flag. Posts recorded at the same moment
 * all add up; only a double record of the same post collides and retries.
 */
export const recordWar = async (
  postId: string,
  battles: BattleDef[]
): Promise<void> => {
  const eventKey = warRecordedKey(postId);
  const contribution = accumulateWarResults(battles, { wins: {}, losses: {} });
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(eventKey, postDeletedKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.unwatch();
        return;
      }
      const recorded = await redis.get(eventKey);
      if (recorded) {
        await tx.unwatch();
        return;
      }
      await tx.multi();
      for (const [name, delta] of Object.entries(contribution.wins)) await tx.hIncrBy(WINS, name, int(delta));
      for (const [name, delta] of Object.entries(contribution.losses)) await tx.hIncrBy(LOSSES, name, int(delta));
      if (Object.keys(contribution.names).length) await tx.hSet(NAMES, contribution.names);
      if (Object.keys(contribution.icons).length) await tx.hSet(ICONS, contribution.icons);
      await tx.set(eventKey, '1');
      const committed = await tx.exec();
      if (committed !== null) {
        await redis.del(TOP_CACHE);
        return;
      }
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction already closed */ }
      console.error('recordWar failed', error);
      throw error;
    }
  }
  throw new Error(`Could not record Community War for ${postId}`);
};

const readTop = async (limit: number): Promise<WarEntry[]> => {
  const [wins, losses, names, icons] = await Promise.all([
    redis.hGetAll(WINS),
    redis.hGetAll(LOSSES),
    redis.hGetAll(NAMES),
    redis.hGetAll(ICONS),
  ]);
  const entries: WarEntry[] = Object.keys(wins)
    .filter((key) => int(wins[key]) > 0)
    .map((key) => ({
      name: names[key] ?? key,
      wins: int(wins[key]),
      losses: Math.max(0, int(losses[key])),
      ...(icons[key] ? { icon: icons[key] } : {}),
    }));
  return entries
    .sort((x, y) => y.wins - x.wins || x.losses - y.losses)
    .slice(0, limit);
};

// Page loads that find the cache empty at the same moment share one rebuild in
// this server isolate instead of each reading all four all-time hashes.
let rebuilding: Promise<WarEntry[]> | null = null;

const rebuildTop = async (): Promise<WarEntry[]> => {
  const top = await readTop(5);
  // The value and its lifetime are written in one command, so a failure can
  // never leave a cache entry that does not expire.
  await redis.set(TOP_CACHE, JSON.stringify(top), {
    expiration: new Date(Date.now() + TOP_CACHE_SECONDS * 1000),
  });
  return top;
};

/** The top communities by wins, ties broken by fewer losses. */
export const readWar = async (limit = 5): Promise<WarEntry[]> => {
  try {
    if (limit !== 5) return await readTop(limit);
    const cached = await redis.get(TOP_CACHE);
    if (cached) {
      const parsed: unknown = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed as WarEntry[];
    }
    rebuilding ??= rebuildTop().finally(() => { rebuilding = null; });
    return await rebuilding;
  } catch (error) {
    console.error('readWar failed', error);
    return [];
  }
};

/**
 * Drops communities whose totals have fallen to zero. A decrement can leave a
 * field at zero (or below, if the totals were already off), and `hIncrBy`
 * cannot delete, so this tidies up afterwards. It WATCHes the shared totals, but
 * it only runs when an edition is deleted, which is rare, and recording never
 * WATCHes anything shared, so it cannot slow players or recordings down.
 */
const tidyWar = async (names: string[]): Promise<void> => {
  if (names.length === 0) return;
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(WINS, LOSSES);
    try {
      const wins: Record<string, string | undefined> = {};
      const losses: Record<string, string | undefined> = {};
      await Promise.all(names.map(async (name) => {
        [wins[name], losses[name]] = await Promise.all([redis.hGet(WINS, name), redis.hGet(LOSSES, name)]);
      }));
      const gone = names.filter((name) => int(wins[name]) <= 0 && int(losses[name]) <= 0);
      const negatives = names.filter((name) => !gone.includes(name) && (int(wins[name]) < 0 || int(losses[name]) < 0));
      if (gone.length === 0 && negatives.length === 0) {
        await tx.unwatch();
        return;
      }
      await tx.multi();
      if (gone.length) {
        await tx.hDel(WINS, gone);
        await tx.hDel(LOSSES, gone);
        await tx.hDel(NAMES, gone);
        await tx.hDel(ICONS, gone);
      }
      for (const name of negatives) {
        if (int(wins[name]) < 0) await tx.hSet(WINS, { [name]: '0' });
        if (int(losses[name]) < 0) await tx.hSet(LOSSES, { [name]: '0' });
      }
      if (await tx.exec() !== null) return;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  console.error('tidyWar: gave up after repeated concurrent updates; stale zero rows are skipped on read');
};

/**
 * Reverse a deleted app edition's Community War contribution exactly once. The
 * subtraction is one transaction with the post's own marker (atomic `hIncrBy`,
 * no read-then-write of the shared totals); the tidy-up of emptied communities
 * runs after it and is safe to repeat, so a trigger retry finishes it.
 */
export const removeWarForPost = async (
  postId: string,
  battles: BattleDef[],
): Promise<void> => {
  const eventKey = warRecordedKey(postId);
  const contribution = accumulateWarResults(battles, { wins: {}, losses: {} });
  const touched = [...new Set([...Object.keys(contribution.wins), ...Object.keys(contribution.losses)])];
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(eventKey, postDeletedKey(postId));
    try {
      const status = await redis.get(eventKey);
      if (status === 'deleted') {
        await tx.unwatch();
        await tidyWar(touched);
        await redis.del(TOP_CACHE);
        return;
      }
      if (status !== '1') {
        await tx.multi();
        await tx.set(eventKey, 'deleted');
        if (await tx.exec() !== null) return;
        continue;
      }
      await tx.multi();
      for (const [name, delta] of Object.entries(contribution.wins)) await tx.hIncrBy(WINS, name, -int(delta));
      for (const [name, delta] of Object.entries(contribution.losses)) await tx.hIncrBy(LOSSES, name, -int(delta));
      await tx.set(eventKey, 'deleted');
      if (await tx.exec() !== null) {
        await tidyWar(touched);
        await redis.del(TOP_CACHE);
        return;
      }
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  throw new Error(`Could not reverse Community War for deleted post ${postId}`);
};
