import { reddit, redis } from '@devvit/web/server';
import { T3 } from '@devvit/shared-types/tid.js';
import type { BattleDef } from '../../content';
import { readListingPages } from '../../listing-utils';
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

/** Most comments read when looking for the starter comment, and how many each request fetches. */
export const STARTER_SCAN_LIMIT = 1000;
export const STARTER_SCAN_PAGE_SIZE = 100;

type ThreadComment = Awaited<ReturnType<ReturnType<typeof reddit.getComments>['get']>>[number];

/**
 * Reads a post's comments a page at a time until `isIt` matches one, and returns that comment, or
 * undefined when none matches, with how many comments were read. The starter comment is the app's
 * first comment on the post, so it is among the OLDEST: `old` finds it on the first page whatever
 * the crowd has since written, where reading newest first had to read to the end of a busy thread
 * (and could not reach it at all past the limit). A comment the app has only just written is among
 * the newest: `new` finds it on the first page.
 */
const findInThread = async (
  postId: string,
  sort: 'old' | 'new',
  isIt: (comment: ThreadComment) => boolean | Promise<boolean>
): Promise<{ found: ThreadComment | undefined; read: number }> => {
  let found: ThreadComment | undefined;
  const comments = await readListingPages(
    reddit.getComments({ postId: T3(postId), sort, limit: STARTER_SCAN_LIMIT, pageSize: STARTER_SCAN_PAGE_SIZE }),
    {
      pageSize: STARTER_SCAN_PAGE_SIZE,
      limit: STARTER_SCAN_LIMIT,
      done: async (page) => {
        for (const comment of page) {
          if (await isIt(comment)) {
            found = comment;
            return true;
          }
        }
        return false;
      },
    }
  );
  return { found, read: comments.length };
};

export const ensureStarterComment = async (postId: string, battles: BattleDef[]) => {
  if (await redis.get(postDeletedKey(postId))) return;
  // A user/moderator deletion is authoritative: do not recreate a deleted prompt.
  if (await redis.get(promptSuppressedKey(postId)) === '1') return;
  // Redis is only a hint: verify the comment still exists and is still pinned.
  // A moderator may have removed/unpinned it since the previous request.
  const storedId = await redis.get(promptCommentKey(postId));
  const appUserPromise = reddit.getAppUser();
  const isStarter = async (comment: ThreadComment): Promise<boolean> =>
    (storedId ? comment.id === storedId : false) ||
    (comment.authorName === (await appUserPromise)?.username && comment.body.startsWith(STARTER_COMMENT_PREFIX));
  const [{ found: existing, read: commentsRead }] = await Promise.all([
    findInThread(postId, 'old', isStarter),
    appUserPromise,
  ]);
  if (existing) {
    await redis.set(promptCommentKey(postId), existing.id);
    await redis.expire(
      promptCommentKey(postId),
      await isTestPost(postId) ? TEST_POST_TTL_SECONDS : POST_DATA_TTL_SECONDS
    );
    if (!existing.stickied) await existing.distinguish(true);
    const { found: confirmed } = await findInThread(postId, 'old', (comment) => comment.id === existing.id);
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
    // On a very busy post the read is cut off at the scan limit. The starter is among the oldest
    // comments, so it is almost always inside the cut, but not seeing it after a read that hit the
    // limit still proves nothing, so leave the stored pointer alone.
    if (commentsRead >= STARTER_SCAN_LIMIT) return;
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
  const { found: confirmed } = await findInThread(postId, 'new', (candidate) => candidate.id === comment.id);
  if (!confirmed || await redis.get(promptSuppressedKey(postId)) === '1' || await redis.get(postDeletedKey(postId))) {
    await redis.del(promptCommentKey(postId));
    await suppressPromptCreation(postId);
    if (confirmed) await confirmed.delete();
    return;
  }
  if (!confirmed.stickied) await confirmed.distinguish(true);
};
