import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import { T1 } from '@devvit/shared-types/tid.js';
import type { ErrorBody, GameState } from '../../../shared/game';
import {
  APP_NAME,
  LEGACY_APP_NAMES,
  cleanTake,
  shareText,
} from '../../../shared/game';
import { chartLine } from '../../../shared/chart';
import { isCompletedInteractionClaim } from '../../claim-utils';
import { commentAsPlayer } from '../../core/as-player';
import {
  claimComment,
  completeComment,
  interactionClaimValue,
  isStaleInteractionClaim,
  releaseComment,
  rememberPostedComment,
} from '../../core/claims';
import { readGate } from '../../core/edition';
import { commentedKey, isPostClosed, promptCommentKey } from '../../core/hive';
import { recordComment } from '../../core/stats';
import { invalidateTakes } from '../../core/takes';
import { buildState } from './build-state';
import { fail } from './common';

export const comment = new Hono();

/** The optional hot take from a /comment body. Empty when there isn't one. */
const takeFrom = (body: unknown): string => {
  if (typeof body !== 'object' || body === null) {
    return '';
  }
  const take: unknown = Reflect.get(body, 'take');
  return typeof take === 'string' ? cleanTake(take) : '';
};

comment.post('/comment', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorBody>(fail('postId is missing from context'), 400);
  }
  // No body (an older client) or not JSON just means no hot take.
  const take = takeFrom(await c.req.json().catch(() => null));

  try {
    const username = await reddit.getCurrentUsername();
    if (!username) {
      return c.json<ErrorBody>(fail('Log in to Reddit to play'), 401);
    }

    const { day, test, closed } = await readGate(postId);
    if (day === null || closed) {
      return c.json<ErrorBody>(fail('This edition has closed to new comments.'), 409);
    }
    if (test) {
      return c.json<ErrorBody>(fail('Sharing is disabled on moderator test posts.'), 403);
    }
    const state = await buildState(postId, username);
    const mine = state.mine;
    if (!mine) return c.json<ErrorBody>(fail('Play the game first'), 400);
    const promptId = await redis.get(promptCommentKey(postId));
    if (!promptId || !promptId.startsWith('t1_')) {
      return c.json<ErrorBody>(fail('The result thread is not ready. Try again shortly.'), 503);
    }
    const text = shareText(state.dayNumber, mine, take, chartLine(state.chart));
    const marker = await interactionClaimValue(commentedKey(postId), username);
    if (isCompletedInteractionClaim(marker)) return c.json<GameState>(state);
    // If a process died after Reddit accepted the comment, detect the side
    // effect before reclaiming its expired lease. This makes retries idempotent.
    if (isStaleInteractionClaim(marker)) {
      // Result comments are replies to the pinned starter comment. Older ones
      // may be top-level, so search both places.
      const [topLevel, rootReplies] = await Promise.all([
        reddit.getComments({ postId, sort: 'new', limit: 1000, pageSize: 100 }).all(),
        reddit.getCommentById(T1(promptId)).then((root) => root.replies.all()),
      ]);
      const comments = [...topLevel, ...rootReplies];
      const stableResultPrefixes = [APP_NAME, ...LEGACY_APP_NAMES].map((name) => `**${name} #${state.dayNumber}**:`);
      const existing = comments.find((comment) =>
        comment.authorName.toLowerCase() === username.toLowerCase() &&
        stableResultPrefixes.some((prefix) => comment.body.trimStart().startsWith(prefix))
      );
      if (existing) {
        const remembered = await rememberPostedComment(existing.id, postId, username, 'share');
        if (!remembered) {
          return c.json<ErrorBody>(fail('That result comment was deleted before it could be recorded.'), 409);
        }
        const token = await claimComment(postId, username);
        if (token) await completeComment(postId, username, token, existing.id);
        return c.json<GameState>(state);
      }
    }
    const token = await claimComment(postId, username);
    if (!token) {
      const current = await interactionClaimValue(commentedKey(postId), username);
      if (isCompletedInteractionClaim(current)) return c.json<GameState>(state);
      return c.json<ErrorBody>(fail('Your result comment is still being posted. Check the comments in a moment.'), 425);
    }
    // Set once Reddit has accepted the comment. After that a failure must not
    // release the claim: a retry would post a second comment. The claim's lease
    // then expires and the stale-claim path finds the comment on Reddit.
    let posted: string | null = null;
    try {
      if (await isPostClosed(postId, day)) {
        await releaseComment(postId, username, token);
        return c.json<ErrorBody>(fail('This edition has closed to new comments.'), 409);
      }
      posted = await commentAsPlayer(promptId, text, username);
      if (!posted) {
        await releaseComment(postId, username, token);
        return c.json<ErrorBody>(
          fail("Posting as you isn't enabled for this app yet."), 403
        );
      }
      const remembered = await rememberPostedComment(posted, postId, username, 'share');
      if (!remembered) {
        await releaseComment(postId, username, token);
        return c.json<ErrorBody>(fail('Your result comment was deleted before it could be recorded.'), 409);
      }
      const completed = await completeComment(postId, username, token, posted);
      if (!completed) {
        await releaseComment(postId, username, token);
        return c.json<ErrorBody>(fail('Your result comment could not be recorded. Check the comments before trying again.'), 409);
      }
      await recordComment(day);
      try {
        await invalidateTakes(postId);
      } catch (error) {
        // The comment is already posted and recorded; a stale hot-takes card
        // expires by itself, so this must never turn into an error for the player.
        console.error('invalidateTakes failed', error);
      }
      return c.json<GameState>(state);
    } catch (error) {
      if (posted === null) await releaseComment(postId, username, token);
      throw error;
    }
  } catch (error) {
    console.error('comment failed', error);
    return c.json<ErrorBody>(
      fail('Could not post your result. Try again.'),
      500
    );
  }
});
