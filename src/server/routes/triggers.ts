import { Hono } from 'hono';
import type { OnAppInstallRequest, TriggerResponse } from '@devvit/web/shared';
import { context, redis, reddit } from '@devvit/web/server';
import { T3 } from '@devvit/shared-types/tid.js';
import { createPost } from '../core/post';
import { commentRemovalFromEvent, derivedPostIdsFromIndex, postIdFromRemovalEvent } from '../privacy-utils';
import {
  isAppOwnedPost, pitchCommentTargetKey, pitchCommentDeletedKey, pitchTargetsKey, promptCommentKey, postDeletedKey,
  suppressPromptCreation, purgeAppPostData, readBattles,
} from '../core/hive';
import { invalidateTakes } from '../core/takes';
import { forgetPostedComment } from '../core/claims';
import { removeWarForPost } from '../core/war';

export const triggers = new Hono();

triggers.post('/on-app-install', async (c) => {
  try {
    const post = await createPost();
    const input = await c.req.json<OnAppInstallRequest>();

    if (!post) {
      return c.json<TriggerResponse>(
        {
          status: 'success',
          message: `The daily post is scheduled for 14:00 UTC or is already published in r/${context.subredditName} (trigger: ${input.type})`,
        },
        200
      );
    }

    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `Post created in subreddit ${context.subredditName} with id ${post.id} (trigger: ${input.type})`,
      },
      200
    );
  } catch (error) {
    console.error('Error creating post', error);
    return c.json<TriggerResponse>(
      {
        status: 'error',
        message: 'Failed to create post',
      },
      400
    );
  }
});


/**
 * Deletes an app-owned edition and all editions derived from pitches in it.
 * The tombstone is written before traversing children or performing Reddit
 * side effects, so concurrent writers cannot resurrect the deleted edition.
 * `visited` also protects against corrupt/cyclic Redis linkage metadata.
 */
const removeAppEdition = async (
  postId: string,
  removeOnReddit: boolean,
  visited = new Set<string>(),
): Promise<void> => {
  if (!/^t3_[a-z0-9]+$/i.test(postId) || visited.has(postId)) return;
  visited.add(postId);
  if (!(await isAppOwnedPost(postId))) return;

  await redis.set(postDeletedKey(postId), '1');
  await redis.expire(postDeletedKey(postId), 60 * 60 * 24 * 30);

  const [battles, targets] = await Promise.all([
    readBattles(postId),
    redis.hGetAll(pitchTargetsKey(postId)),
  ]);

  // A pitch from this edition may already have been selected into a later
  // SubClash post. Deleting the source post must remove that derived post too.
  const derivedPostIds = derivedPostIdsFromIndex(targets);
  for (const derivedPostId of derivedPostIds) {
    await removeAppEdition(derivedPostId, true, visited);
  }

  // For comment deletion, the derived edition still exists on Reddit and must
  // be deleted there before its stored copy is purged. Do not swallow failures:
  // return 500 so Reddit can retry the trigger instead of leaving copied content.
  if (removeOnReddit) {
    const derivedPost = await reddit.getPostById(T3(postId));
    await derivedPost.delete();
  }

  await removeWarForPost(postId, battles);
  await purgeAppPostData(postId);
};

const handlePostRemoval = async (payload: unknown) => {
  const postId = postIdFromRemovalEvent(payload);
  if (!postId || !(await isAppOwnedPost(postId))) return;
  // Reddit already removed this post. Also cascade to all editions derived
  // from its pitches before deleting this edition's own retained content.
  await removeAppEdition(postId, false);
};

const handleCommentRemoval = async (payload: unknown) => {
  const removed = commentRemovalFromEvent(payload);
  if (!removed || !(await isAppOwnedPost(removed.postId))) return;

  // A pitch builder may already be resolving this comment. This tombstone is
  // checked by the same transaction that links a source pitch to a new edition.
  await redis.set(pitchCommentDeletedKey(removed.commentId), '1');
  await redis.expire(pitchCommentDeletedKey(removed.commentId), 60 * 60 * 24 * 30);

  // Deleting an ordinary comment must not disable the parent game post.
  // Release only the exact one-time action marker without retaining comment text.
  await forgetPostedComment(removed.commentId, removed.postId);
  await invalidateTakes(removed.postId);

  // If the single score-thread root was deleted, never silently recreate it.
  if (await redis.get(promptCommentKey(removed.postId)) === removed.commentId) {
    await redis.del(promptCommentKey(removed.postId));
    await suppressPromptCreation(removed.postId);
  }

  // A selected community pitch is content derived from this exact comment.
  // Remove the app-created edition (and editions derived from its pitches).
  const derivedPostId = await redis.get(pitchCommentTargetKey(removed.commentId));
  if (derivedPostId) await removeAppEdition(derivedPostId, true);
};

for (const path of ['/on-post-delete', '/on-automoderator-filter-post']) {
  triggers.post(path, async (c) => {
    try {
      await handlePostRemoval(await c.req.json<unknown>());
      return c.json({ status: 'success' }, 200);
    } catch (error) {
      console.error(`post deletion cleanup failed (${path})`, error);
      return c.json({ status: 'error', message: 'Post deletion cleanup failed' }, 500);
    }
  });
}

for (const path of ['/on-comment-delete', '/on-automoderator-filter-comment']) {
  triggers.post(path, async (c) => {
    try {
      await handleCommentRemoval(await c.req.json<unknown>());
      return c.json({ status: 'success' }, 200);
    } catch (error) {
      console.error(`comment deletion cleanup failed (${path})`, error);
      return c.json({ status: 'error', message: 'Comment deletion cleanup failed' }, 500);
    }
  });
}
