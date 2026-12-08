import { reddit, redis } from '@devvit/web/server';
import { T3 } from '@devvit/shared-types/tid.js';
import type { BattleDef } from '../../content';
import {
  POST_DATA_TTL_SECONDS,
  TEST_POST_TTL_SECONDS,
  isTestPost,
  postDeletedKey,
  promptCommentKey,
  promptSuppressedKey,
  suppressPromptCreation,
} from '../hive';

const STARTER_COMMENT_PREFIX = 'Back a community, then guess how the crowd splits.';

/** Most comments read when looking for the starter comment. */
const STARTER_SCAN_LIMIT = 1000;

export const ensureStarterComment = async (postId: string, battles: BattleDef[]) => {
  if (await redis.get(postDeletedKey(postId))) return;
  // A user/moderator deletion is authoritative: do not recreate a deleted prompt.
  if (await redis.get(promptSuppressedKey(postId)) === '1') return;
  // Redis is only a hint: verify the comment still exists and is still pinned.
  // A moderator may have removed/unpinned it since the previous request.
  const storedId = await redis.get(promptCommentKey(postId));
  const [existingComments, appUser] = await Promise.all([
    reddit.getComments({ postId: T3(postId), sort: 'new', limit: STARTER_SCAN_LIMIT, pageSize: 100 }).all(),
    reddit.getAppUser(),
  ]);
  const existing = existingComments.find((comment) =>
    (storedId ? comment.id === storedId : false) ||
    (comment.authorName === appUser?.username && comment.body.startsWith(STARTER_COMMENT_PREFIX))
  );
  if (existing) {
    await redis.set(promptCommentKey(postId), existing.id);
    await redis.expire(
      promptCommentKey(postId),
      await isTestPost(postId) ? TEST_POST_TTL_SECONDS : POST_DATA_TTL_SECONDS
    );
    if (!existing.stickied) await existing.distinguish(true);
    const confirmed = (await reddit.getComments({ postId: T3(postId), sort: 'new', limit: 1000, pageSize: 100 }).all())
      .find((comment) => comment.id === existing.id);
    if (!confirmed || await redis.get(promptSuppressedKey(postId)) === '1' || await redis.get(postDeletedKey(postId))) {
      await redis.del(promptCommentKey(postId));
      await suppressPromptCreation(postId);
      if (confirmed) await confirmed.delete();
      return;
    }
    if (!confirmed.stickied) await confirmed.distinguish(true);
    return;
  }
  if (storedId) {
    // On a very busy post the newest-first read is cut off at the scan limit and
    // the (older) starter comment may simply be past the end. Not seeing it then
    // proves nothing, so leave the stored pointer alone.
    if (existingComments.length >= STARTER_SCAN_LIMIT) return;
    // A stored prompt that is no longer present was removed by a user or mod.
    // Never replace it with a new sticky comment.
    await redis.del(promptCommentKey(postId));
    await suppressPromptCreation(postId);
    return;
  }
  const pitched = battles.find((battle) => battle.author !== undefined);
  const credit = pitched
    ? `\n\nToday's r/${pitched.a} vs r/${pitched.b} was suggested by a community member. Thanks for starting the fight.`
    : '';
  const trending = battles.find((battle) => battle.kind === 'trending');
  const discovery = trending
    ? `\n\nNobody curated r/${trending.a} vs r/${trending.b}. Both appeared on Reddit's popular feed when this post went up, and the app paired them.`
    : '';
  if (await redis.get(postDeletedKey(postId))) return;
  const comment = await reddit.submitComment({
    id: T3(postId),
    text:
      `${STARTER_COMMENT_PREFIX} The stats are locked in when this post goes up, so the winners can't move.\n\n` +
      `**Want your rivalry in tomorrow's clash?** Pitch it inside the game, where you can pick the stat, the time window and whether higher or lower wins, or reply here with a line like ` +
      '`r/cats vs r/dogs` (add `members`, `comments` or `score` to pick what they are judged on). Pitches enter the rotation only after a moderator replies `!approve`. A moderator can reply `!reject` to block one.' +
      credit + discovery,
  });
  // Persist the returned ID before sticky/pin side effects, then verify Reddit
  // still exposes the comment. This closes the race where its delete event is
  // delivered before the first Redis pointer write.
  await redis.set(promptCommentKey(postId), comment.id);
  await redis.expire(
    promptCommentKey(postId),
    await isTestPost(postId) ? TEST_POST_TTL_SECONDS : POST_DATA_TTL_SECONDS
  );
  if (await redis.get(promptSuppressedKey(postId)) === '1' || await redis.get(postDeletedKey(postId))) {
    await comment.delete();
    await redis.del(promptCommentKey(postId));
    return;
  }
  await comment.distinguish(true);
  const confirmed = (await reddit.getComments({ postId: T3(postId), sort: 'new', limit: 1000, pageSize: 100 }).all())
    .find((candidate) => candidate.id === comment.id);
  if (!confirmed || await redis.get(promptSuppressedKey(postId)) === '1' || await redis.get(postDeletedKey(postId))) {
    await redis.del(promptCommentKey(postId));
    await suppressPromptCreation(postId);
    if (confirmed) await confirmed.delete();
    return;
  }
  if (!confirmed.stickied) await confirmed.distinguish(true);
};
