import { redis } from '@devvit/web/server';
import { pitchRecordFrom } from '../pitch-hash';
import type { PitchRecord } from '../pitch-hash';
import { commentedKey, interactionGuardKey, pitchAttemptKey, pitchedKey, postDeletedKey, pitchCommentDeletedKey, userCommentsKey, userCommentRefKey, USER_DATA_TTL_SECONDS } from './hive';
import { interactionCompletionValue, isCompletionForComment, isCompletedInteractionClaim, isStaleInteractionClaim } from '../claim-utils';

export { isStaleInteractionClaim } from '../claim-utils';


const CLAIM_TTL_SECONDS = 60 * 60 * 24 * 30;

/** Read the marker for a user's one-time post interaction. */
export const interactionClaimValue = (key: string, username: string): Promise<string | undefined> =>
  redis.hGet(key, username);

const pause = (maxMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.random() * maxMs));

/**
 * Reserve a one-time comment/pitch operation with a recoverable lease. A
 * process crash cannot leave a permanent claim: after three minutes a retry
 * may verify whether the Reddit side effect already exists, then reclaim it.
 *
 * A player's first claim is one atomic `hSetNX` on the shared marker hash, so
 * any number of players can claim at once. Only reclaiming an expired lease
 * needs a transaction, and it WATCHes that player's own guard key, never the
 * shared hash.
 */
const claimOnce = async (key: string, postId: string, username: string): Promise<string | null> => {
  const guard = interactionGuardKey(key, username);
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt > 0) await pause(25);
    if (await redis.get(postDeletedKey(postId))) return null;
    const token = `pending:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    if (await redis.hSetNX(key, username, token) === 1) {
      await redis.expire(key, CLAIM_TTL_SECONDS);
      // A post deleted while this claim was being written must not keep it.
      if (await redis.get(postDeletedKey(postId))) {
        await redis.hDel(key, [username]);
        return null;
      }
      return token;
    }
    const tx = await redis.watch(guard, postDeletedKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.unwatch();
        return null;
      }
      const current = await redis.hGet(key, username);
      if (current === undefined || current === null) {
        // Released between the two commands: claim it afresh.
        await tx.unwatch();
        continue;
      }
      if (isCompletedInteractionClaim(current)) {
        await tx.unwatch();
        return null;
      }
      if (current && !isStaleInteractionClaim(current)) {
        await tx.unwatch();
        return null;
      }
      await tx.multi();
      await tx.hSet(key, { [username]: token });
      await tx.expire(key, CLAIM_TTL_SECONDS);
      await tx.set(guard, token);
      await tx.expire(guard, CLAIM_TTL_SECONDS);
      const committed = await tx.exec();
      if (committed !== null) return token;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  throw new Error(`Could not reserve interaction for ${username}`);
};

const finishOnce = async (
  key: string,
  postId: string,
  username: string,
  token: string,
  complete: boolean,
  commentId?: string,
): Promise<boolean> => {
  const guard = interactionGuardKey(key, username);
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt > 0) await pause(25);
    // A comment can be deleted after Reddit accepts it but before the request
    // finishes its Redis claim. Watch that exact comment tombstone as part of
    // the completion transaction so a late completion cannot resurrect the
    // one-time action marker after the deletion handler has cleared its index.
    const commentDeletedKey = complete && commentId ? pitchCommentDeletedKey(commentId) : null;
    const watchedKeys = commentDeletedKey
      ? [guard, postDeletedKey(postId), commentDeletedKey]
      : [guard, postDeletedKey(postId)];
    const tx = await redis.watch(...watchedKeys);
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.unwatch();
        return false;
      }
      const current = await redis.hGet(key, username);
      if (current !== token) {
        await tx.unwatch();
        return false;
      }
      const commentDeleted = commentDeletedKey ? await redis.get(commentDeletedKey) : null;
      await tx.multi();
      if (commentDeleted) await tx.hDel(key, [username]);
      else if (complete) await tx.hSet(key, { [username]: interactionCompletionValue(commentId) });
      else await tx.hDel(key, [username]);
      await tx.set(guard, token);
      await tx.expire(guard, CLAIM_TTL_SECONDS);
      const committed = await tx.exec();
      if (committed !== null) return !commentDeleted;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  throw new Error(`Could not finish interaction for ${username}`);
};


/** Rate-limit expensive Reddit validation with a single expiring Redis key. */
export const claimPitchAttempt = async (postId: string, username: string): Promise<boolean> => {
  const key = pitchAttemptKey(postId, username);
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(key, postDeletedKey(postId));
    try {
      if (await redis.get(postDeletedKey(postId))) {
        await tx.unwatch();
        return false;
      }
      const existing = await redis.get(key);
      if (existing) {
        await tx.unwatch();
        return false;
      }
      await tx.multi();
      await tx.set(key, String(Date.now()));
      await tx.expire(key, 60);
      const committed = await tx.exec();
      if (committed !== null) return true;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  throw new Error(`Could not reserve pitch validation for ${username}`);
};

export const claimComment = (postId: string, username: string): Promise<string | null> =>
  claimOnce(commentedKey(postId), postId, username);
export const completeComment = (postId: string, username: string, token: string, commentId?: string): Promise<boolean> =>
  finishOnce(commentedKey(postId), postId, username, token, true, commentId);
export const releaseComment = (postId: string, username: string, token: string): Promise<boolean> =>
  finishOnce(commentedKey(postId), postId, username, token, false);

export const claimPitch = (postId: string, username: string): Promise<string | null> =>
  claimOnce(pitchedKey(postId), postId, username);
export const completePitch = (postId: string, username: string, token: string, commentId?: string): Promise<boolean> =>
  finishOnce(pitchedKey(postId), postId, username, token, true, commentId);
export const releasePitch = (postId: string, username: string, token: string): Promise<boolean> =>
  finishOnce(pitchedKey(postId), postId, username, token, false);

type PostedCommentAction = 'share' | 'pitch';
type PostedCommentReference = {
  postId: string;
  username: string;
  action: PostedCommentAction;
  createdAt: number;
  /** A pitch only: a fingerprint of the text the app posted, never the text itself. */
  pitchHash?: string;
};

/** Keep only a short-lived reverse index so Reddit deletion events can clear
 * the user's one-time action marker without retaining comment text. */
export const rememberPostedComment = async (
  commentId: string, postId: string, username: string, action: PostedCommentAction, pitchHash?: string,
): Promise<boolean> => {
  const reference: PostedCommentReference = {
    postId, username, action, createdAt: Date.now(),
    ...(action === 'pitch' && pitchHash !== undefined ? { pitchHash } : {}),
  };
  const referenceKey = userCommentRefKey(commentId);
  const indexKey = userCommentsKey(postId);
  // The shared per-post index is deliberately not WATCHed: `hSet` on it is
  // atomic, and a deletion of this same comment collides on `referenceKey`.
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(referenceKey, postDeletedKey(postId), pitchCommentDeletedKey(commentId));
    try {
      const [postDeleted, commentDeleted] = await Promise.all([
        redis.get(postDeletedKey(postId)),
        redis.get(pitchCommentDeletedKey(commentId)),
      ]);
      if (postDeleted || commentDeleted) {
        await tx.unwatch();
        return false;
      }
      await tx.multi();
      await tx.set(referenceKey, JSON.stringify(reference));
      await tx.expire(referenceKey, USER_DATA_TTL_SECONDS);
      await tx.hSet(indexKey, { [commentId]: '1' });
      await tx.expire(indexKey, USER_DATA_TTL_SECONDS);
      if (await tx.exec() !== null) return true;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction already closed */ }
      throw error;
    }
  }
  throw new Error(`Could not remember comment ${commentId} for post ${postId}`);
};

/** What the app has on record about a pitch comment: posted by the app with a fingerprint, without one, or not at all. */
export const readPitchRecord = async (commentId: string): Promise<PitchRecord> =>
  pitchRecordFrom(await redis.get(userCommentRefKey(commentId)));

/** Remove the user-action ledger entry when its Reddit comment is deleted.
 * The reference, reverse index and one-time marker are changed in one WATCH
 * transaction. Duplicate deletion deliveries therefore cannot clear a newer
 * comment's marker after the player has already posted again. It WATCHes the
 * comment's own reference and that player's guard key, never a shared hash.
 */
export const forgetPostedComment = async (
  commentId: string, expectedPostId: string,
): Promise<PostedCommentReference | null> => {
  const referenceKey = userCommentRefKey(commentId);
  const indexKey = userCommentsKey(expectedPostId);
  const shareKey = commentedKey(expectedPostId);
  const pitchKey = pitchedKey(expectedPostId);

  const parseReference = (raw: string | null | undefined): PostedCommentReference | null => {
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null) {
        const value = parsed as Record<string, unknown>;
        if (
          value['postId'] === expectedPostId &&
          typeof value['username'] === 'string' &&
          typeof value['createdAt'] === 'number' && Number.isFinite(value['createdAt']) &&
          (value['action'] === 'share' || value['action'] === 'pitch')
        ) {
          return value as PostedCommentReference;
        }
      }
    } catch {
      // A malformed reference is still removed; it cannot identify a safe
      // user marker to clear.
    }
    return null;
  };

  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt > 0) await pause(25);
    // The reference says whose marker to guard, so read it before WATCHing and
    // confirm it is unchanged once the WATCH is in place.
    const peeked = await redis.get(referenceKey);
    const peekedReference = parseReference(peeked);
    const peekedMarker = peekedReference?.action === 'share' ? shareKey : pitchKey;
    const guards = peekedReference ? [interactionGuardKey(peekedMarker, peekedReference.username)] : [];
    const tx = await redis.watch(referenceKey, ...guards);
    try {
      const raw = await redis.get(referenceKey);
      if (raw !== peeked) {
        await tx.unwatch();
        continue;
      }
      const reference = parseReference(raw);
      const markerKey = reference?.action === 'share' ? shareKey : pitchKey;
      const marker = reference ? await redis.hGet(markerKey, reference.username) : undefined;
      const clearMarker = Boolean(reference && isCompletionForComment(marker, commentId, reference.createdAt));

      await tx.multi();
      await tx.del(referenceKey);
      await tx.hDel(indexKey, [commentId]);
      if (reference && clearMarker) {
        const guard = interactionGuardKey(markerKey, reference.username);
        await tx.hDel(markerKey, [reference.username]);
        await tx.set(guard, commentId);
        await tx.expire(guard, CLAIM_TTL_SECONDS);
      }
      if (await tx.exec() !== null) return reference;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  throw new Error(`Could not forget deleted comment ${commentId}`);
};
