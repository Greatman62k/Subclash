import { reddit, redis } from '@devvit/web/server';
import { BATTLES_PER_DAY, gameDayFor } from '../../shared/game';
import type { BattleDef } from '../content';
import { battlesKey, dayKey, getDay, isPostId, readBattles, expirePostData, postDeletedKey, seedLockKey } from './hive';
import { buildBattles } from './reddit-data';

export class BattlesUnavailableError extends Error {
  constructor(postId: string, readonly archived = false) {
    super(`No battles stored for ${postId}`);
    this.name = 'BattlesUnavailableError';
  }
}

const SEED_LOCK_TTL_SECONDS = 60;
const WAIT_STEP_MS = 400;
const WAIT_TRIES = 8;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const complete = (battles: BattleDef[]): boolean => battles.length === BATTLES_PER_DAY;

const acquireSeedLock = async (postId: string): Promise<string | null> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const lockKey = seedLockKey(postId);
    const tx = await redis.watch(lockKey);
    try {
      const held = await redis.get(lockKey);
      if (held) {
        await tx.unwatch();
        return null;
      }
      await tx.multi();
      await tx.set(lockKey, token);
      await tx.expire(lockKey, SEED_LOCK_TTL_SECONDS);
      const committed = await tx.exec();
      if (committed !== null) return token;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction already closed */ }
      throw error;
    }
  }
  return null;
};

const releaseSeedLock = async (postId: string, token: string): Promise<void> => {
  const lockKey = seedLockKey(postId);
  const tx = await redis.watch(lockKey);
  try {
    const held = await redis.get(lockKey);
    if (held !== token) {
      await tx.unwatch();
      return;
    }
    await tx.multi();
    await tx.del(lockKey);
    await tx.exec();
  } catch (error) {
    try { await tx.unwatch(); } catch { /* transaction already closed */ }
    throw error;
  }
};

const inferDayFromPost = async (postId: string): Promise<number> => {
  if (!isPostId(postId)) throw new Error(`Invalid post id ${postId}`);
  const post = await reddit.getPostById(postId);
  return gameDayFor(post.createdAt);
};

export const ensureBattles = async (postId: string): Promise<BattleDef[]> => {
  if (await redis.get(postDeletedKey(postId))) throw new BattlesUnavailableError(postId, true);
  const existing = await readBattles(postId);
  if (complete(existing)) return existing;

  const token = await acquireSeedLock(postId);
  if (!token) {
    for (let attempt = 0; attempt < WAIT_TRIES; attempt++) {
      await sleep(WAIT_STEP_MS);
      const seeded = await readBattles(postId);
      if (complete(seeded)) return seeded;
    }
    throw new BattlesUnavailableError(postId);
  }

  try {
    if (await redis.get(postDeletedKey(postId))) throw new BattlesUnavailableError(postId, true);
    const raced = await readBattles(postId);
    if (complete(raced)) return raced;
    let day = await getDay(postId);
    if (day === null) {
      day = await inferDayFromPost(postId);
    }
    if (day !== gameDayFor(new Date())) {
      // Historical editions must never be silently rebuilt from today's stats.
      throw new BattlesUnavailableError(postId, true);
    }
    const battles = await buildBattles(day, []);
    if (!complete(battles)) {
      console.error(`ensureBattles: only ${battles.length} of ${BATTLES_PER_DAY} built for ${postId}`);
      throw new BattlesUnavailableError(postId);
    }
    const tx = await redis.watch(postDeletedKey(postId), battlesKey(postId), dayKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.unwatch();
        throw new BattlesUnavailableError(postId, true);
      }
      const storedRaw = await redis.get(battlesKey(postId));
      if (storedRaw) {
        const stored = await readBattles(postId);
        if (complete(stored)) {
          await tx.unwatch();
          return stored;
        }
      }
      await tx.multi();
      await tx.set(dayKey(postId), String(day));
      await tx.set(battlesKey(postId), JSON.stringify(battles));
      const committed = await tx.exec();
      if (committed === null) throw new Error('Seed write conflicted with another update');
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction already closed */ }
      throw error;
    }
    if (await redis.get(postDeletedKey(postId))) throw new BattlesUnavailableError(postId, true);
    await expirePostData(postId);
    console.log(`ensureBattles: seeded ${postId} for day ${day}`);
    return battles;
  } finally {
    await releaseSeedLock(postId, token);
  }
};
