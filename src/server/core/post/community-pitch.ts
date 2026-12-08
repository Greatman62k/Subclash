import { context, reddit, redis } from '@devvit/web/server';
import { T1 } from '@devvit/shared-types/tid.js';
import { parsePitch } from '../../../shared/game';
import type { CommunityPitch } from '../../content';
import { pickApprovedPitches } from '../../pitch-select';
import { loadBannedWords } from '../banned-words';
import { readPitchRecord } from '../claims';
import { judgePitch } from '../../pitch-hash';
import type { PitchComment } from '../../pitch-select';
import {
  isPostId,
  postDeletedKey,
  postForDayKey,
  promptCommentKey,
} from '../hive';

const MIN_PITCH_SCORE = 2;

const toPitchComment = (comment: {
  id: string;
  parentId: string;
  authorName: string;
  body: string;
  score: number;
  removed: boolean;
  distinguishedBy?: string | undefined;
  /** Whether the author edited it. Read defensively: a missing flag counts as not edited. */
  edited?: boolean | undefined;
}): PitchComment => ({
  id: comment.id,
  parentId: comment.parentId,
  authorName: comment.authorName,
  body: comment.body,
  score: comment.score,
  removed: comment.removed,
  distinguished: comment.distinguishedBy !== undefined,
  edited: comment.edited === true,
});

/**
 * Reads yesterday's thread and returns its moderator-approved valid pitches,
 * best score first (at most MAX_RANKED_PITCHES). The build tries them in
 * order, so a pitch that cannot be resolved does not cost the day its pitch.
 * Supports both top-level comments and replies to the game's pinned starter
 * comment. A pitch its author edited is skipped, because the body read here
 * is the current one and may not be what a moderator approved. Reddit's edited
 * flag can fail open, so a pitch the app posted must also match its fingerprint
 * (`pitch-hash.ts`); one posted before fingerprints were kept is not used.
 */
export const findCommunityPitches = async (day: number): Promise<CommunityPitch[]> => {
  try {
    if (day < 1) return [];
    const previousPostId = await redis.hGet(postForDayKey(day - 1), 'id');
    if (!previousPostId || !isPostId(previousPostId)) return [];
    if (await redis.get(postDeletedKey(previousPostId))) return [];
    const subredditName = context.subredditName;
    if (!subredditName) return [];
    const [comments, appUser, promptId, moderators, banned] = await Promise.all([
      reddit.getComments({ postId: previousPostId, sort: 'top', limit: 1000, pageSize: 100 }).all(),
      reddit.getAppUser(),
      redis.get(promptCommentKey(previousPostId)),
      reddit.getModerators({ subredditName, limit: 100, pageSize: 100 }).all(),
      loadBannedWords(),
    ]);
    const repliesOf = async (commentId: string): Promise<PitchComment[]> =>
      (await reddit.getCommentById(T1(commentId)).then((comment) => comment.replies.all())).map(toPitchComment);
    // The listing holds top-level comments only, so a pitch written as a reply
    // to the pinned starter comment has to be read from that comment.
    const underSticky = promptId?.startsWith('t1_') ? await repliesOf(promptId).catch(() => []) : [];
    const selected = await pickApprovedPitches({
      comments: [...comments.map(toPitchComment), ...underSticky],
      rootIds: new Set(promptId ? [previousPostId, promptId] : [previousPostId]),
      moderators: new Set(moderators.map((moderator) => moderator.username.toLowerCase())),
      appUser: appUser?.username,
      minScore: MIN_PITCH_SCORE,
      // The word of a pitch is printed in the post, so the moderators' list is
      // applied here as well: a word added since a pitch was approved drops it.
      parse: (body) => parsePitch(body, banned),
      repliesOf,
      // The edited flag fails open, so a pitch the app posted is also checked
      // against the fingerprint it kept. Done only for approved pitches.
      verify: async (comment) => {
        const verdict = judgePitch(await readPitchRecord(comment.id), comment.body);
        if (verdict !== 'ok') {
          console.warn(`pitch ${comment.id} skipped: ${verdict === 'changed' ? 'its text no longer matches what the app posted' : 'the app posted it before fingerprints were kept'}`);
        }
        return verdict === 'ok';
      },
    });
    return selected.map(({ pitch, comment }) => ({
      ...pitch,
      author: comment.authorName,
      commentId: comment.id,
      sourcePostId: previousPostId,
    }));
  } catch (error) {
    console.error('findCommunityPitches failed', error);
    return [];
  }
};
