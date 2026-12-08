import { redis } from '@devvit/web/server';
import type { Bests, PitchStats, XpState } from '../../shared/game';
import { EMPTY_BESTS } from '../../shared/game';
import { bankedXpFrom, bestsFrom } from './bests';
import { bestKey, finalizedUsersKey } from './hive';
import { EMPTY_PITCH_STATS, pitchStatsFrom } from './pitch-stats';

/**
 * Everything a request needs from a player's one small hash (bestKey): their
 * bests, their pitch counters and the XP they have banked. They live in one
 * hash so that they share a lifetime (and a WATCH key), which also means one
 * read can answer for all three. Reading it three times, as /state did, spent
 * calls for nothing, and could show three moments of the same hash.
 */
export type UserRecord = { bests: Bests; pitchStats: PitchStats; bankedXp: number };

/** What a player with nothing stored, or a failed read, shows. */
export const EMPTY_USER_RECORD: UserRecord = { bests: EMPTY_BESTS, pitchStats: EMPTY_PITCH_STATS, bankedXp: 0 };

/**
 * The player's hash in one call. Best effort, like each of the readers it
 * replaces: null when the read fails (play is never blocked), which shows as
 * no bests, no pitch counters and no XP bar (`EMPTY_USER_RECORD` for the parts
 * that fall back to zeros).
 */
export const readUserRecord = async (username: string): Promise<UserRecord | null> => {
  try {
    const stored = await redis.hGetAll(bestKey(username));
    return { bests: bestsFrom(stored), pitchStats: pitchStatsFrom(stored), bankedXp: bankedXpFrom(stored) };
  } catch (error) {
    console.error('readUserRecord failed', error);
    return null;
  }
};

/**
 * Whether this edition's XP is already inside the banked number (the player's
 * per-edition finalize marker). Null when the read fails. It belongs in the
 * same round as the record it qualifies: the finalizer commits both at once,
 * so reading them a round apart could show a day as counted that the banked
 * number does not hold yet.
 */
export const readXpCounted = async (postId: string, username: string): Promise<boolean | null> => {
  try {
    return (await redis.hGet(finalizedUsersKey(postId), username)) === '1';
  } catch (error) {
    console.error('readXpCounted failed', error);
    return null;
  }
};

/** The XP bar: null when either part could not be read, as readXp is. */
export const xpStateFrom = (record: UserRecord | null, counted: boolean | null): XpState | null =>
  record === null || counted === null ? null : { banked: record.bankedXp, counted };
