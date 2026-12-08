import { redis } from '@devvit/web/server';
import { dateForEdition, editionFor, gameDayFor } from '../../shared/game';

const statsKey = (date: string): string => `stats:${date}`;

/** The date key for the active 14:00 UTC game edition. */
export const currentStatsDate = (): string =>
  dateForEdition(editionFor(gameDayFor(new Date()))).toISOString().slice(0, 10);

type Field = 'plays' | 'comments' | 'pitches';

/** Date key for the edition that owns this interaction. */
export const statsDateForDay = (day: number): string =>
  dateForEdition(editionFor(day)).toISOString().slice(0, 10);

const STATS_TTL_SECONDS = 60 * 60 * 24 * 45;

/**
 * Bump a counter for the owning edition and (re)set its 45-day lifetime. The
 * TTL is set after every increment, not only the first: a failed `expire` on the
 * first write would otherwise leave the key with no expiry for good, whereas now
 * the next increment repairs it. Keys are per edition date, so writes stop on
 * their own and the sliding lifetime ends 45 days after the last one.
 */
const bump = async (field: Field, day: number): Promise<void> => {
  const key = statsKey(statsDateForDay(day));
  await redis.hIncrBy(key, field, 1);
  await redis.expire(key, STATS_TTL_SECONDS);
};

const record = async (field: Field, day: number): Promise<void> => {
  try {
    await bump(field, day);
  } catch (error) {
    console.error(`record ${field} failed`, error);
  }
};

export const recordPlay = (day: number): Promise<void> => record('plays', day);
export const recordComment = (day: number): Promise<void> => record('comments', day);
export const recordPitch = (day: number): Promise<void> => record('pitches', day);

export type DayStats = {
  date: string;
  plays: number;
  comments: number;
  pitches: number;
};

export const readStats = async (date: string): Promise<DayStats> => {
  const raw = await redis.hGetAll(statsKey(date));
  return {
    date,
    plays: parseInt(raw['plays'] ?? '0', 10) || 0,
    comments: parseInt(raw['comments'] ?? '0', 10) || 0,
    pitches: parseInt(raw['pitches'] ?? '0', 10) || 0,
  };
};
