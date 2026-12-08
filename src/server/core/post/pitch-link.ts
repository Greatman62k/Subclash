import { redis } from '@devvit/web/server';
import {
  pitchCommentDeletedKey,
  pitchCommentTargetKey,
  pitchSourceCommentKey,
  pitchSourcePostKey,
  pitchTargetsKey,
  postDeletedKey,
} from '../hive';

export class PitchSourceRemovedError extends Error {
  constructor() {
    super('The source community-pitch post was deleted before its edition could be saved');
    this.name = 'PitchSourceRemovedError';
  }
}

export const linkPitchToSource = async (
  derivedPostId: string,
  sourcePostId: string,
  commentId: string,
): Promise<void> => {
  const sourceDeleted = postDeletedKey(sourcePostId);
  const sourceTargets = pitchTargetsKey(sourcePostId);
  const sourceComment = pitchSourceCommentKey(derivedPostId);
  const sourcePost = pitchSourcePostKey(derivedPostId);
  const target = pitchCommentTargetKey(commentId);
  const commentDeleted = pitchCommentDeletedKey(commentId);

  for (let attempt = 0; attempt < 5; attempt++) {
    // The shared per-source index `sourceTargets` is deliberately not WATCHed: its
    // `hSet` is atomic, and a deletion of the source edition writes `sourceDeleted`
    // before it reads that index, so a link that races the deletion still aborts.
    const tx = await redis.watch(sourceDeleted, commentDeleted, sourceComment, sourcePost, target);
    try {
      const [sourceIsDeleted, commentIsDeleted] = await Promise.all([
        redis.get(sourceDeleted),
        redis.get(commentDeleted),
      ]);
      if (sourceIsDeleted || commentIsDeleted) {
        await tx.unwatch();
        throw new PitchSourceRemovedError();
      }
      await tx.multi();
      await tx.set(sourceComment, commentId);
      await tx.set(sourcePost, sourcePostId);
      await tx.set(target, derivedPostId);
      await tx.hSet(sourceTargets, { [commentId]: derivedPostId });
      const committed = await tx.exec();
      if (committed !== null) return;
    } catch (error) {
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      if (error instanceof PitchSourceRemovedError) throw error;
      if (attempt === 4) throw error;
    }
  }
  throw new Error(`Could not link pitch comment ${commentId} to derived post ${derivedPostId}`);
};
