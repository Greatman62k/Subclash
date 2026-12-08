import { redis } from '@devvit/web/server';
import { BATTLES_PER_DAY, crowdPercent } from '../../../shared/game';
import type { BattleDef } from '../../content';
import { aggregateFromPlays } from '../../aggregate-utils';
import { isTestPost } from './post-meta';
import {
  POST_DATA_TTL_SECONDS,
  TEST_POST_TTL_SECONDS,
  USER_DATA_TTL_SECONDS,
  aggKey,
  aggVersionKey,
  postDeletedKey,
  resultsKey,
} from './keys';

/** How many players backed each side of one battle. */
export type BattleAgg = {
  backersA: number;
  backersB: number;
};

export type Agg = {
  players: number;
  battles: BattleAgg[];
};

export const int = (raw: string | undefined): number => parseInt(raw ?? '0', 10) || 0;

const AGG_VERSION = '2';

/**
 * The crowd aggregate and its version marker must expire together. If the
 * marker went first, the next read would rebuild the aggregate from a plays
 * hash that has already expired and overwrite the final totals with zeros. So
 * the aggregate is always queued before its marker, and every writer of either
 * key sets both lifetimes in the same transaction.
 */
export const aggregateRetentionSeconds = (testPost: boolean): number =>
  testPost ? TEST_POST_TTL_SECONDS : POST_DATA_TTL_SECONDS;

// One rebuild per post per server isolate. Simultaneous first requests for an
// unmigrated post all wait on the same promise instead of each reading the whole
// plays hash before the first commit lands.
const migrating = new Map<string, Promise<void>>();

/**
 * Rebuild the crowd aggregate once from the authoritative per-user play hash.
 * The previous implementation claimed a play before issuing four independent
 * increments, so a Redis interruption could leave an accepted play missing
 * from one or more counters. This migration repairs those existing posts.
 * WATCH on both source and target makes it safe against concurrent new plays.
 */
const migrate = async (postId: string): Promise<void> => {
  const versionKey = aggVersionKey(postId);
  const resultKey = resultsKey(postId);
  const aggregateKey = aggKey(postId);
  const testPost = await isTestPost(postId);
  // The overwhelmingly common path avoids WATCH/transaction setup entirely.
  if (await redis.get(versionKey) === AGG_VERSION) return;

  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(versionKey, resultKey, aggregateKey, postDeletedKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.unwatch();
        return;
      }
      if (await redis.get(versionKey) === AGG_VERSION) {
        await tx.unwatch();
        return;
      }
      const stored = await redis.hGetAll(resultKey);
      const counts = aggregateFromPlays(Object.values(stored));
      await tx.multi();
      await tx.hSet(aggregateKey, {
        n: String(counts.n),
        a0: String(counts.a0), b0: String(counts.b0),
        a1: String(counts.a1), b1: String(counts.b1),
        a2: String(counts.a2), b2: String(counts.b2),
      });
      await tx.set(versionKey, AGG_VERSION);
      // Legacy result hashes predate explicit TTLs, so migrate their retention
      // at the same time as their counters.
      await tx.expire(resultKey, testPost ? TEST_POST_TTL_SECONDS : USER_DATA_TTL_SECONDS);
      await tx.expire(aggregateKey, aggregateRetentionSeconds(testPost));
      await tx.expire(versionKey, aggregateRetentionSeconds(testPost));
      const committed = await tx.exec();
      if (committed !== null) return;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  throw new Error(`Could not reconcile crowd aggregate for ${postId}`);
};

export const ensureAggregateMigrated = async (postId: string): Promise<void> => {
  // The overwhelmingly common path avoids WATCH/transaction setup entirely.
  if (await redis.get(aggVersionKey(postId)) === AGG_VERSION) return;
  const running = migrating.get(postId);
  if (running) return running;
  const job = migrate(postId).finally(() => { migrating.delete(postId); });
  migrating.set(postId, job);
  return job;
};

/** True when the post's crowd aggregate is already at the current version, so its counts can be read as they are. */
export const isAggregateCurrent = async (postId: string): Promise<boolean> =>
  (await redis.get(aggVersionKey(postId))) === AGG_VERSION;

/**
 * The counts, read as they stand. Only for a caller that has seen the version
 * marker current (or has just migrated), so a read of an unmigrated post can
 * never be mistaken for its totals. readAgg is the one that checks for you.
 */
export const readMigratedAgg = async (postId: string): Promise<Agg> => {
  const raw = await redis.hGetAll(aggKey(postId));
  const battles: BattleAgg[] = [];
  for (let i = 0; i < BATTLES_PER_DAY; i++) {
    battles.push({ backersA: int(raw[`a${i}`]), backersB: int(raw[`b${i}`]) });
  }
  return { players: int(raw['n']), battles };
};

/**
 * The counts, for a caller that read the version marker itself (isAggregateCurrent)
 * and so knows whether the post still has to be migrated. Migrates first when it
 * does, then reads, which is all readAgg does, minus its own look at the marker.
 */
export const readAggSeen = async (postId: string, current: boolean): Promise<Agg> => {
  if (!current) await ensureAggregateMigrated(postId);
  return readMigratedAgg(postId);
};

export const readAgg = async (postId: string): Promise<Agg> => {
  await ensureAggregateMigrated(postId);
  return readMigratedAgg(postId);
};

/** The crowd's current split on one battle, as the percent backing A. */
export const crowdFor = (battle: BattleDef, agg: BattleAgg | undefined): number =>
  crowdPercent(
    agg?.backersA ?? 0,
    (agg?.backersA ?? 0) + (agg?.backersB ?? 0),
    battle.seed
  );
