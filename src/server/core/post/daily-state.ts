import { redis } from '@devvit/web/server';
import type { BattleDef } from '../../content';
import { dailyCreationKey } from '../hive';

export const DAILY_LEASE_MS = 20 * 60 * 1000;
export const DAILY_TTL_SECONDS = 60 * 60 * 24 * 400;

export type DailyState = {
  status: 'pending' | 'prepared' | 'complete';
  owner: string;
  updatedAt: number;
  battles?: BattleDef[];
  postId?: string;
};

const parseDailyState = (raw: string | null | undefined): DailyState | null => {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const item = value as Record<string, unknown>;
    if (
      (item['status'] !== 'pending' && item['status'] !== 'prepared' && item['status'] !== 'complete') ||
      typeof item['owner'] !== 'string' ||
      typeof item['updatedAt'] !== 'number'
    ) return null;
    return {
      status: item['status'],
      owner: item['owner'],
      updatedAt: item['updatedAt'],
      ...(Array.isArray(item['battles']) ? { battles: item['battles'] as BattleDef[] } : {}),
      ...(typeof item['postId'] === 'string' ? { postId: item['postId'] } : {}),
    };
  } catch {
    return null;
  }
};

export const claimDailyCreation = async (
  day: number
): Promise<{ owner: string; previous: DailyState | null } | null> => {
  const key = dailyCreationKey(day);
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(key);
    try {
      const previousRaw = await redis.get(key);
      const previous = parseDailyState(previousRaw);
      if (previous?.status === 'complete') {
        const safePrevious: DailyState = previous.battles
          ? { ...previous, battles: previous.battles.map(({ author: _author, ...battle }) => battle) }
          : previous;
        const encoded = JSON.stringify(safePrevious);
        if (previousRaw !== encoded) {
          await tx.multi();
          await tx.set(key, encoded);
          await tx.expire(key, DAILY_TTL_SECONDS);
          await tx.exec();
        } else {
          await tx.unwatch();
        }
        return null;
      }
      if (previous && Date.now() - previous.updatedAt < DAILY_LEASE_MS) {
        await tx.unwatch();
        return null;
      }
      const owner = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const next: DailyState = {
        status: previous?.battles ? 'prepared' : 'pending',
        owner,
        updatedAt: Date.now(),
        ...(previous?.battles ? { battles: previous.battles } : {}),
        // The post an earlier attempt submitted, so a retry reads it by id instead of searching for it.
        ...(previous?.postId ? { postId: previous.postId } : {}),
      };
      await tx.multi();
      await tx.set(key, JSON.stringify(next));
      await tx.expire(key, DAILY_TTL_SECONDS);
      const committed = await tx.exec();
      if (committed !== null) {
        return { owner, previous: next };
      }
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction already closed */ }
      throw error;
    }
  }
  throw new Error(`Could not acquire daily post lease for day ${day}`);
};

export const updateOwnedDailyState = async (
  day: number,
  owner: string,
  next: DailyState
): Promise<boolean> => {
  const key = dailyCreationKey(day);
  const tx = await redis.watch(key);
  try {
    const current = parseDailyState(await redis.get(key));
    if (!current || current.owner !== owner) {
      await tx.unwatch();
      return false;
    }
    const safeNext: DailyState = next.battles
      ? { ...next, battles: next.battles.map(({ author: _author, ...battle }) => battle) }
      : next;
    await tx.multi();
    await tx.set(key, JSON.stringify(safeNext));
    await tx.expire(key, DAILY_TTL_SECONDS);
    const committed = await tx.exec();
    if (committed !== null) {
      return true;
    }
    return false;
  } catch (error) {
    try { await tx.unwatch(); } catch { /* transaction already closed */ }
    throw error;
  }
};
