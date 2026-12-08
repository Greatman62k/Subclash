import { redis } from '@devvit/web/server';
import type { Chart } from '../../shared/chart';
import { CHART_CELLS, chartSubject, isCell } from '../../shared/chart';
import type { Battle } from '../../shared/game';
import { gameDayFor } from '../../shared/game';
import { chartCountsKey, chartVotersKey, closedKey, interactionGuardKey, isTestPost, POST_DATA_TTL_SECONDS, TEST_POST_TTL_SECONDS, USER_DATA_TTL_SECONDS, postDeletedKey } from './hive';


/** Votes per square for one post. */
export const readChartCounts = async (postId: string): Promise<number[]> => {
  const raw = await redis.hGetAll(chartCountsKey(postId));
  return Array.from(
    { length: CHART_CELLS },
    (_, i) => parseInt(raw[`c${i}`] ?? '0', 10) || 0
  );
};

/** Today's chart as one player sees it, or null when the day has none. */
export const readChart = async (
  postId: string,
  day: number,
  battles: Battle[],
  username: string
): Promise<Chart | null> => {
  const subject = chartSubject(day, battles);
  if (!subject) {
    return null;
  }
  const [counts, stored] = await Promise.all([
    readChartCounts(postId),
    redis.hGet(chartVotersKey(postId), username),
  ]);
  const cell = stored === undefined ? null : Number(stored);
  const mine = isCell(cell) ? cell : null;
  return {
    ...subject,
    mine,
    counts: mine === null ? null : counts,
    voters: counts.reduce((sum, n) => sum + n, 0),
  };
};

/**
 * One square per player per post. A second try changes nothing.
 *
 * The square and its count go in together: one transaction stores the player's
 * square, adds one to that square's count and writes the player's own guard
 * key, so there is never a vote without its count (and nothing to roll back if
 * the process dies halfway). Only that player's guard key and the rarely
 * written closed/deleted flags are WATCHed, never the shared voters or counts
 * hashes, so players voting at the same moment cannot abort each other. A double
 * submit by one player collides on the guard key; the loser retries, sees the
 * stored square and changes nothing. The vote can never be counted after the
 * edition closes or is deleted.
 */
export const placeOnChart = async (
  postId: string,
  username: string,
  cell: number,
  day: number,
  /** Whether the edition is a test post, when the caller has just read it. Read here when it has not. */
  knownTest?: boolean
): Promise<boolean> => {
  const voterKey = chartVotersKey(postId);
  const countKey = chartCountsKey(postId);
  const guard = interactionGuardKey(voterKey, username);
  const test = knownTest ?? await isTestPost(postId);
  const retention = test ? TEST_POST_TTL_SECONDS : POST_DATA_TTL_SECONDS;
  const voterRetention = test ? TEST_POST_TTL_SECONDS : USER_DATA_TTL_SECONDS;
  const unavailable = async (): Promise<boolean> => {
    const [closed, deleted] = await Promise.all([
      redis.get(closedKey(postId)), redis.get(postDeletedKey(postId)),
    ]);
    return Boolean(closed || deleted) || day !== gameDayFor(new Date());
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(guard, closedKey(postId), postDeletedKey(postId));
    try {
      if (await unavailable()) {
        await tx.unwatch();
        return false;
      }
      const placed = await redis.hGet(voterKey, username);
      if (placed !== undefined && placed !== null) {
        await tx.unwatch();
        return true;
      }
      await tx.multi();
      await tx.hSet(voterKey, { [username]: String(cell) });
      // Votes are created after post metadata, so their retention is set here.
      await tx.expire(voterKey, voterRetention);
      await tx.hIncrBy(countKey, `c${cell}`, 1);
      await tx.expire(countKey, retention);
      await tx.set(guard, String(cell));
      await tx.expire(guard, voterRetention);
      if (await tx.exec() !== null) return true;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction already closed */ }
      throw error;
    }
  }
  throw new Error('Could not place chart vote after repeated concurrent updates');
};
