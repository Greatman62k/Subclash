import { redis } from '@devvit/web/server';
import type { Bests, StandingBeat, XpState } from '../../shared/game';
import { EMPTY_BESTS, applyBests, beatFromCounts, cleanXp, xpForDay } from '../../shared/game';
import { finalizedKey as postFinalizedKey, finalizedUsersKey, POST_DATA_TTL_SECONDS, USER_DATA_TTL_SECONDS, postDeletedKey, scoreDistKey, bestKey } from './hive';

// Each player's all-time bests, one small hash per user. Best effort: a
// failed read or write never blocks playing, it just means no bests to show.

const int = (raw: string | undefined): number => parseInt(raw ?? '0', 10) || 0;

/**
 * What a player's hash (bestKey) says about their bests. A pure reading of the
 * hash, so every reader of it (readBests, the one-call user record) agrees.
 */
export const bestsFrom = (stored: Record<string, string>): Bests => ({
  day: int(stored['day']),
  streak: int(stored['streak']),
  perfect: int(stored['perfect']),
  broke: [],
});

/** The XP a player's hash has banked so far. */
export const bankedXpFrom = (stored: Record<string, string>): number => cleanXp(int(stored['xp']));

export const readBests = async (username: string): Promise<Bests> => {
  try {
    return bestsFrom(await redis.hGetAll(bestKey(username)));
  } catch (error) {
    console.error('readBests failed', error);
    return EMPTY_BESTS;
  }
};

/**
 * The player's banked XP, kept in the same hash as their bests (so it shares
 * their 30-day lifetime), and whether this edition is already inside it. An
 * edition is banked when it is finalized, so until then the result screen adds
 * today's XP on top; after it, the screen shows the banked number as it is.
 * Null when the read fails: the bar is left out, play is never blocked.
 */
export const readXp = async (postId: string, username: string): Promise<XpState | null> => {
  try {
    const [banked, finalized] = await Promise.all([
      redis.hGet(bestKey(username), 'xp'),
      redis.hGet(finalizedUsersKey(postId), username),
    ]);
    return { banked: cleanXp(int(banked)), counted: finalized === '1' };
  } catch (error) {
    console.error('readXp failed', error);
    return null;
  }
};

/**
 * Finalize one player's closed edition exactly once. The per-post username
 * marker and the all-time bests are committed together, so a retry after a
 * partial finalization is safe without imposing chronological access order.
 * The day's XP is banked in the same transaction, so it is added exactly once too.
 */
export const recordBestsForDay = async (
  postId: string,
  username: string,
  total: number,
  streak: number,
  perfect: boolean
): Promise<Bests> => {
  const key = bestKey(username);
  const finalizedKey = finalizedUsersKey(postId);
  for (let attempt = 0; attempt < 5; attempt++) {
    const deletedKey = postDeletedKey(postId);
    // WATCH only this player's own bests hash and the deleted flag. Every commit
    // writes the bests hash, so two visits to the same player still collide and
    // the loser re-reads the marker. The per-post marker hash is shared by every
    // player in a finalize batch, so watching it made them abort each other.
    const tx = await redis.watch(key, deletedKey);
    try {
      // The three reads are independent, so they go out together: one round trip
      // instead of three. They are all issued after WATCH, so a write to the
      // bests hash or the deleted flag from here on fails the commit and sends the
      // loser round again, exactly as when they were read one after another. The
      // marker is not watched, but the bests hash is written by every commit, so
      // a rival that marks this player first has always touched a watched key.
      const [deleted, done, stored] = await Promise.all([
        redis.get(deletedKey),
        redis.hGet(finalizedKey, username),
        redis.hGetAll(key),
      ]);
      if (deleted) {
        await tx.unwatch();
        return readBests(username);
      }
      const previous: Bests = {
        day: int(stored['day']),
        streak: int(stored['streak']),
        perfect: int(stored['perfect']),
        broke: [],
      };
      if (done === '1') {
        await tx.unwatch();
        return previous;
      }
      const next = applyBests(previous, total, streak, perfect);
      const xp = cleanXp(int(stored['xp']) + xpForDay({ total, streak, perfect }));
      await tx.multi();
      await tx.hSet(key, {
        day: String(next.day),
        streak: String(next.streak),
        perfect: String(next.perfect),
        xp: String(xp),
      });
      await tx.hSet(finalizedKey, { [username]: '1' });
      // The day's score counts: one more player on this total. Written in the same
      // commit as the finalized marker, so a retry can never count a player twice.
      // Counts only, no username, so it keeps the aggregate lifetime, not the 30 days.
      await tx.hIncrBy(scoreDistKey(postId), String(total), 1);
      await tx.expire(scoreDistKey(postId), POST_DATA_TTL_SECONDS);
      await tx.expire(key, USER_DATA_TTL_SECONDS);
      await tx.expire(finalizedKey, USER_DATA_TTL_SECONDS);
      const committed = await tx.exec();
      if (committed !== null) return next;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction already closed */ }
      throw error;
    }
  }
  throw new Error(`Could not finalize bests for ${username} on post ${postId}`);
};

/**
 * Where a finished day stands among everyone who played it, from the score
 * counts written at finalize. Null until the edition is finalized, when too few
 * players finished, or when the counts are missing or incomplete (an edition
 * finalized before the counts were kept, or a run still in progress), so the
 * number is never made from part of a day.
 */
export const readBeat = async (
  postId: string,
  total: number,
  players: number
): Promise<StandingBeat | null> => {
  try {
    if (!(await redis.get(postFinalizedKey(postId)))) return null;
    return beatFromScores(await redis.hGetAll(scoreDistKey(postId)), total, players);
  } catch (error) {
    console.error('readBeat failed', error);
    return null;
  }
};

/**
 * The standing from the score counts as they were read (the hash at
 * scoreDistKey), for a caller that checked the finalized marker itself. Null
 * for no counts, or for a partial set: finalized players are the day's
 * players, give or take a stored play that could not be read, and a
 * distribution well short of that is a partial one.
 */
export const beatFromScores = (
  raw: Record<string, string> | null,
  total: number,
  players: number
): StandingBeat | null => {
  if (!raw) return null;
  const counts: Record<string, number> = {};
  let counted = 0;
  for (const [score, value] of Object.entries(raw)) {
    const count = parseInt(value, 10) || 0;
    counts[score] = count;
    counted += count;
  }
  if (counted < Math.floor(players * 0.9)) return null;
  return beatFromCounts(counts, total);
};
