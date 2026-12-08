import { redis } from '@devvit/web/server';
import type { Pick } from '../../../shared/game';
import { BATTLES_PER_DAY, streakInfoFor } from '../../../shared/game';
import { streakKey, testStreakKey } from '../../core/hive';

export type StoredPlay = { picks: Pick[]; streak: number };

export const FALLBACK_PICK: Pick = { side: 'A', guessA: 50 };

export const isPick = (value: unknown): value is Pick => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v: Record<string, unknown> = { ...value };
  return (
    (v['side'] === 'A' || v['side'] === 'B') && typeof v['guessA'] === 'number'
  );
};

export const parseStored = (raw: string | undefined): StoredPlay | null => {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const v: Record<string, unknown> = { ...parsed };
    const picks = v['picks'];
    const streak = v['streak'];
    if (
      Array.isArray(picks) &&
      picks.length === BATTLES_PER_DAY &&
      picks.every(isPick) &&
      typeof streak === 'number'
    ) {
      return { picks, streak };
    }
    return null;
  } catch {
    return null;
  }
};

/** The streak before today's play, so the splash can say it is on the line. */
export const readStreak = async (username: string, day: number, testPostId?: string) => {
  try {
    const key = testPostId ? testStreakKey(testPostId, username) : streakKey(username);
    const stored = await redis.hGetAll(key);
    const lastRaw = stored['last'];
    const last = lastRaw === undefined ? Number.NaN : parseInt(lastRaw, 10);
    const count = parseInt(stored['count'] ?? '0', 10) || 0;
    return streakInfoFor(Number.isNaN(last) ? null : last, count, day, new Date());
  } catch (error) {
    console.error('readStreak failed', error);
    return { count: 0, atRisk: false };
  }
};
