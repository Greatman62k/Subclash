import { reddit, redis } from '@devvit/web/server';
import { T1 } from '@devvit/shared-types/tid.js';
import type { Take } from '../../shared/game';
import {
  isPostId,
  postDeletedKey,
  promptCommentKey,
  takesGenerationKey,
  takesKey,
  takesRefreshKey,
  userCommentsKey,
} from './hive';
import { pickTakes } from '../takes';
import { logDuration } from './telemetry';

/** Reading a thread is a Reddit API call, so one read serves everyone for this long. */
const CACHE_SECONDS = 120;
/** Comments read per refresh. The top of the thread is what matters. */
const COMMENTS_READ = 200;
// Collapse concurrent cache misses in this server isolate into one Reddit read.
const inFlight = new Map<string, Promise<Take[]>>();
const REFRESH_LOCK_TTL_SECONDS = 20;
const GENERATION_TTL_SECONDS = 60 * 60 * 24 * 180;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const acquireRefreshLock = async (postId: string): Promise<string | null> => {
  const key = takesRefreshKey(postId);
  const token = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const tx = await redis.watch(key);
  try {
    if (await redis.get(key)) {
      await tx.unwatch();
      return null;
    }
    await tx.multi();
    await tx.set(key, token);
    await tx.expire(key, REFRESH_LOCK_TTL_SECONDS);
    return await tx.exec() === null ? null : token;
  } catch (error) {
    try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
    throw error;
  }
};

const releaseRefreshLock = async (postId: string, token: string): Promise<void> => {
  const key = takesRefreshKey(postId);
  const tx = await redis.watch(key);
  try {
    if (await redis.get(key) !== token) {
      await tx.unwatch();
      return;
    }
    await tx.multi();
    await tx.del(key);
    await tx.exec();
  } catch (error) {
    try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
    throw error;
  }
};


/**
 * Invalidate the shared cache so an older refresh cannot repopulate it. Plain
 * commands are enough and never conflict, however many comments land at once:
 * bumping the generation first makes every refresh that started earlier refuse
 * to cache (`cacheIfGenerationCurrent` checks it under WATCH), and the cache is
 * dropped after, so nothing stale survives either order of the two steps.
 */
export const invalidateTakes = async (postId: string): Promise<void> => {
  const token = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
  await redis.set(takesGenerationKey(postId), token);
  await redis.expire(takesGenerationKey(postId), GENERATION_TTL_SECONDS);
  await redis.del(takesKey(postId));
};

const cacheIfGenerationCurrent = async (
  postId: string,
  expectedGeneration: string,
  takes: Take[]
): Promise<boolean> => {
  const generationKey = takesGenerationKey(postId);
  const deletedKey = postDeletedKey(postId);
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(generationKey, deletedKey);
    try {
      if (await redis.get(deletedKey)) {
        await tx.unwatch();
        return false;
      }
      const current = (await redis.get(generationKey)) ?? '';
      if (current !== expectedGeneration) {
        await tx.unwatch();
        return false;
      }
      await tx.multi();
      await tx.set(takesKey(postId), JSON.stringify(takes));
      await tx.expire(takesKey(postId), CACHE_SECONDS);
      if (await tx.exec() !== null) return true;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  return false;
};

const isTake = (value: unknown): value is Take => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v: Record<string, unknown> = { ...value };
  return (
    typeof v['id'] === 'string' &&
    typeof v['author'] === 'string' &&
    typeof v['text'] === 'string' &&
    typeof v['score'] === 'number' &&
    typeof v['url'] === 'string'
  );
};

const readCache = async (postId: string): Promise<Take[] | null> => {
  const raw = await redis.get(takesKey(postId));
  if (!raw) {
    return null;
  }
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed) && parsed.every(isTake) ? parsed : null;
};

/**
 * The top hot takes on today's post, read from its comments through Devvit's
 * Reddit API. Never throws: no takes just means the card isn't shown.
 */
export const readTakes = async (postId: string): Promise<Take[]> => {
  const existing = inFlight.get(postId);
  if (existing) {
    const shared = await existing;
    return await redis.get(postDeletedKey(postId)) ? [] : shared;
  }
  const request = (async (): Promise<Take[]> => {
    const startedAt = performance.now();
    try {
      if (await redis.get(postDeletedKey(postId))) return [];
      const cached = await readCache(postId);
      if (await redis.get(postDeletedKey(postId))) return [];
      if (cached) return cached;
      if (!isPostId(postId)) return [];
      const generation = (await redis.get(takesGenerationKey(postId))) ?? '';
      const lock = await acquireRefreshLock(postId);
      if (!lock) {
        // Another app instance owns the Reddit read. Wait briefly for its cache
        // write instead of issuing the same expensive thread request again.
        for (let attempt = 0; attempt < 8; attempt++) {
          await sleep(250);
          if (await redis.get(postDeletedKey(postId))) return [];
          const shared = await readCache(postId);
          if (await redis.get(postDeletedKey(postId))) return [];
          if (shared) return shared;
        }
        return [];
      }
      try {
      // Result comments are replies to the pinned starter comment, so that is
      // the only thread read. Without it there is nothing to show.
      const promptId = await redis.get(promptCommentKey(postId));
      if (!promptId || !promptId.startsWith('t1_')) return [];
      const [comments, appUser] = await Promise.all([
        reddit.getCommentById(T1(promptId)).then((root) => root.replies.get(COMMENTS_READ)),
        reddit.getAppUser(),
      ]);
      // Only the comments just read matter, so ask the per-post index about
      // those ids rather than reading an index that grows with every commenter.
      const ids = comments.map((c) => c.id);
      const recorded = ids.length > 0 ? await redis.hMGet(userCommentsKey(postId), ids) : [];
      const takes = pickTakes(
        comments.map((c) => ({
          id: c.id,
          authorName: c.authorName,
          body: c.body,
          score: c.score,
          permalink: c.permalink,
          parentId: c.parentId,
          removed: c.removed,
          spam: c.spam,
          distinguished: c.distinguishedBy !== undefined || c.stickied,
        })),
        {
          parentId: promptId,
          appUser: appUser?.username,
          postedThroughGame: new Set(ids.filter((_, i) => recorded[i] !== null && recorded[i] !== undefined)),
        }
      );
      await cacheIfGenerationCurrent(postId, generation, takes);
      logDuration('takes.refresh', startedAt, { count: takes.length });
      return takes;
      } finally {
        await releaseRefreshLock(postId, lock);
      }
    } catch (error) {
      console.error('readTakes failed', error);
      return [];
    }
  })();
  inFlight.set(postId, request);
  try {
    const takes = await request;
    return await redis.get(postDeletedKey(postId)) ? [] : takes;
  } finally {
    if (inFlight.get(postId) === request) inFlight.delete(postId);
  }
};
