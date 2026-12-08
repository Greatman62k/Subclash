import { redis } from '@devvit/web/server';
import { BATTLES_PER_DAY } from '../../../shared/game';
import type { BattleDef } from '../../content';
import { isBattleDef } from './battle-shape';
import { together } from '../together';
import { battlesKey, pitchAuthorKey, pitchSourceCommentKey } from './keys';

/**
 * The battles a post was created with, stats included. These are a snapshot of
 * the Reddit API at post time, so grading never moves under a player's feet.
 * Returns an empty list when nothing valid is stored.
 */
export const readBattles = async (postId: string): Promise<BattleDef[]> => {
  // The snapshot and the two records that complete it are independent, so they
  // are read together: one round trip, not two. The extra two reads are spent
  // only when there is no valid snapshot, which is the rare case.
  const [raw, pitchAuthor, sourceCommentId] = await together([
    () => redis.get(battlesKey(postId)),
    () => redis.get(pitchAuthorKey(postId)),
    () => redis.get(pitchSourceCommentKey(postId)),
  ]);
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === BATTLES_PER_DAY &&
      parsed.every(isBattleDef)
    ) {
      // Keep pitch author identity in a separate 30-day record. The battle
      // snapshot can remain available for historical grading without retaining
      // a creator's username beyond Reddit's recommended user-data window.
      const pitchIndex = parsed.findIndex((battle) => battle.kind === 'pitch');
      const pitch = pitchIndex >= 0 ? parsed[pitchIndex] : undefined;
      if (pitch) {
        if (pitchAuthor && pitch.author === undefined) pitch.author = pitchAuthor;
        if (sourceCommentId && pitch.pitchCommentId === undefined) pitch.pitchCommentId = sourceCommentId;
      }
      return parsed;
    }
  } catch {
    // fall through to empty
  }
  return [];
};
/**
 * Battles needed to re-score a live result. The polling path only needs the
 * immutable battle snapshot; the pitch author is already in the full state
 * held by the client and is preserved when the refreshed score is merged.
 * This keeps the common polling read to one Redis command.
 */
export const readResultBattles = async (postId: string): Promise<BattleDef[]> => {
  const raw = await redis.get(battlesKey(postId));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length === BATTLES_PER_DAY && parsed.every(isBattleDef)
      ? parsed as BattleDef[]
      : [];
  } catch {
    return [];
  }
};
