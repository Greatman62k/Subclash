import { redis } from '@devvit/web/server';
import type { PitchStats } from '../../shared/game';
import { PITCH_PICKED_XP } from '../../shared/game';
import { USER_DATA_TTL_SECONDS } from './hive';
import { bestKey, pitchCreditsKey } from './hive/keys';

// A player's pitch record lives in the same small hash as their all-time
// bests, so it shares that hash's user-data lifetime: it lasts while the player
// keeps coming back, like their streak and XP. Best effort: a failed read or
// write never blocks pitching or building an edition.

const int = (raw: string | undefined | null): number => Math.max(0, parseInt(raw ?? '0', 10) || 0);

type Stat = keyof PitchStats;

/** Marker field that holds the bonus XP paid for a pick, so a screen only claims XP that was really banked. */
const PICKED_XP_FIELD = 'picked-xp';

const MAX_ATTEMPTS = 5;

/**
 * Add one to a player's counter (and any bonus XP), once per marker. The marker,
 * the counter and the XP are written in one transaction, so a retry (a build
 * that runs again, a repeated request) cannot count twice and a crash cannot
 * leave a count without its XP, or the reverse. The transaction WATCHes the
 * player's own hash, like the finalize step does, so a credit that lands while
 * their XP is being banked makes one of them retry instead of overwriting the
 * other. A marker field always belongs to one player, so watching that player's
 * hash is enough to make two credits for the same marker collide. True when
 * this call counted.
 */
const creditOnce = async (
  markerPostId: string,
  field: string,
  username: string,
  stat: Stat,
  bonusXp = 0
): Promise<boolean> => {
  const markerKey = pitchCreditsKey(markerPostId);
  const userKey = bestKey(username);
  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const tx = await redis.watch(userKey);
      try {
        if (await redis.hGet(markerKey, field)) {
          await tx.unwatch();
          return false;
        }
        await tx.multi();
        await tx.hSet(markerKey, bonusXp > 0 ? { [field]: '1', [PICKED_XP_FIELD]: String(bonusXp) } : { [field]: '1' });
        await tx.expire(markerKey, USER_DATA_TTL_SECONDS);
        await tx.hIncrBy(userKey, stat, 1);
        // The same field recordBestsForDay banks a day's XP into.
        if (bonusXp > 0) await tx.hIncrBy(userKey, 'xp', bonusXp);
        await tx.expire(userKey, USER_DATA_TTL_SECONDS);
        if ((await tx.exec()) !== null) return true;
      } catch (error) {
        try { await tx.unwatch(); } catch { /* transaction already closed */ }
        throw error;
      }
    }
    throw new Error(`could not commit after ${MAX_ATTEMPTS} attempts`);
  } catch (error) {
    console.error(`pitch ${stat} credit failed`, error);
    return false;
  }
};

/** A player sent a pitch from this post. At most one pitch per player per post, so one count. */
export const creditPitched = (sourcePostId: string, username: string): Promise<boolean> =>
  creditOnce(sourcePostId, `pitched:${username}`, username, 'pitched');

/**
 * A player's pitch ran as a battle of this edition. One pitch runs per edition,
 * so one count, and one bonus: PITCH_PICKED_XP goes straight into the player's
 * banked XP, in the same commit as the count.
 */
export const creditPicked = (derivedPostId: string, author: string): Promise<boolean> =>
  creditOnce(derivedPostId, 'picked', author, 'picked', PITCH_PICKED_XP);

/** The bonus XP paid for the pick that made this edition (0 if none was recorded). Holds no username. */
export const readPickedBonus = async (derivedPostId: string): Promise<number> =>
  int(await redis.hGet(pitchCreditsKey(derivedPostId), PICKED_XP_FIELD));

export const EMPTY_PITCH_STATS: PitchStats = { pitched: 0, picked: 0 };

/** A player's pitch counters, from their hash (or the two fields of it). The one reading, shared by every reader. */
export const pitchStatsFrom = (stored: Record<string, string | null | undefined>): PitchStats => ({
  pitched: int(stored['pitched']),
  picked: int(stored['picked']),
});

export const readPitchStats = async (username: string): Promise<PitchStats> => {
  try {
    const [pitched, picked] = await redis.hMGet(bestKey(username), ['pitched', 'picked']);
    return pitchStatsFrom({ pitched, picked });
  } catch (error) {
    console.error('readPitchStats failed', error);
    return EMPTY_PITCH_STATS;
  }
};
