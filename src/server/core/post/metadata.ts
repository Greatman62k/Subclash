import { reddit, redis } from '@devvit/web/server';
import { T3 } from '@devvit/shared-types/tid.js';
import type { BattleDef } from '../../content';
import {
  appCreatedPostKey,
  battlesKey,
  dayKey,
  expirePostData,
  isTestPost,
  pitchAuthorKey,
  postForDayKey,
  purgeAppPostData,
  testPostKey,
} from '../hive';
import { recordWar } from '../war';
import { DAILY_TTL_SECONDS } from './daily-state';
import { creditPicked } from '../pitch-stats';
import { PitchSourceRemovedError, linkPitchToSource } from './pitch-link';

export const savePostMetadata = async (
  post: { id: string },
  day: number,
  battles: BattleDef[],
  testPost: boolean
): Promise<void> => {
  // Mark ownership first so a deletion trigger can identify the post even if it
  // races the remaining metadata writes.
  await redis.set(appCreatedPostKey(post.id), '1');
  await redis.set(dayKey(post.id), String(day));
  const storedBattles = battles.map((battle) => {
    const { author: _author, pitchCommentId: _commentId, ...snapshot } = battle;
    return snapshot;
  });
  await redis.set(battlesKey(post.id), JSON.stringify(storedBattles));
  const pitchedBattle = battles.find((battle) => battle.kind === 'pitch');
  if (pitchedBattle?.author) {
    await redis.set(pitchAuthorKey(post.id), pitchedBattle.author);
    await redis.expire(pitchAuthorKey(post.id), 60 * 60 * 24 * 30);
  }
  if (testPost) {
    await redis.set(testPostKey(post.id), '1');
  } else {
    const dayIndex = postForDayKey(day);
    const existing = await redis.hGet(dayIndex, 'id');
    // Migrate an index polluted by a test post created before test isolation.
    if (!existing || await isTestPost(existing)) {
      await redis.hSet(dayIndex, { id: post.id });
    }
    await redis.expire(dayIndex, DAILY_TTL_SECONDS);
  }
  await expirePostData(post.id);
  // A test post is not linked to its pitch: the link is one-to-one (the comment points at one
  // edition), so a test post made after the real edition would take the pointer from it, and
  // deleting the pitch would then remove the test post and leave the real edition up.
  if (!testPost && pitchedBattle?.pitchCommentId && pitchedBattle.pitchSourcePostId) {
    try {
      await linkPitchToSource(post.id, pitchedBattle.pitchSourcePostId, pitchedBattle.pitchCommentId);
      // Counted only once the link is in, so a pitch whose edition was removed is never credited.
      if (pitchedBattle.author) await creditPicked(post.id, pitchedBattle.author);
    } catch (error) {
      if (error instanceof PitchSourceRemovedError) {
        // A source post or pitch-comment deletion trigger can race this writer.
        // If its tombstone won, do not leave a public edition derived from it.
        await (await reddit.getPostById(T3(post.id))).delete();
        await purgeAppPostData(post.id);
      }
      throw error;
    }
  }
  if (!testPost) await recordWar(post.id, battles);
};
