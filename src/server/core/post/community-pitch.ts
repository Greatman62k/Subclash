import { context, reddit, redis } from '@devvit/web/server';
import { T1 } from '@devvit/shared-types/tid.js';
import { parsePitch } from '../../../shared/game';
import type { CommunityPitch } from '../../content';
import { pickApprovedPitches } from '../../pitch-select';
import { loadBannedWords } from '../banned-words';
import { readPitchRecord } from '../claims';
import { judgePitch } from '../../pitch-hash';
import { readListingPages } from '../../listing-utils';
import type { PitchComment } from '../../pitch-select';
import { editionPostTimeMs } from './edition-time';
import {
  isPostId,
  postDeletedKey,
  postForDayKey,
  promptCommentKey,
} from '../hive';

const MIN_PITCH_SCORE = 2;

/**
 * How long after an edition's post time a failed read of yesterday's thread fails the build. A
 * failed read looks like a thread with no pitches, and the battles are fixed once built, so quietly
 * carrying on would cost the day its community pitch for good. Inside this window the build fails
 * instead and the scheduler retries (every 30 minutes, see daily-state), so a short Reddit error
 * costs nothing. It is bounded because some failures never clear, and a day with no post at all is
 * worse than a day with no pitch: after the window the build carries on without one. 45 minutes
 * allows two attempts, at the post time and 30 minutes on.
 */
export const PITCH_STRICT_WINDOW_MS = 45 * 60 * 1000;

const pitchReadIsStrict = (day: number): boolean => Date.now() < editionPostTimeMs(day) + PITCH_STRICT_WINDOW_MS;

/** The most top-level comments read from yesterday's thread, and how many each request fetches. */
export const PITCH_LISTING_LIMIT = 1000;
export const PITCH_LISTING_PAGE_SIZE = 100;
/** Moderators read to find who may approve a pitch. A larger team than 100 must not lose its later moderators' decisions. */
export const MODERATOR_LISTING_LIMIT = 1000;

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
 * comment. A read that fails, including a pitch whose replies or check could not be read, or whose lookup ran out of time, throws
 * while the edition is young (see PITCH_STRICT_WINDOW_MS); after that it returns what was read.
 * A pitch its author edited is skipped, because the body read here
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
      // The listing is sorted by score, best first, and a pitch needs MIN_PITCH_SCORE to count. So
      // reading stops at the first page where no comment reaches it: nothing after that page can
      // be a pitch. A busy thread costs a page or two, not the ten that reading to the limit did.
      // The whole page has to fall short, not just its first or last comment, so a pinned comment
      // or a page that is not perfectly ordered cannot end the read early.
      readListingPages(
        reddit.getComments({
          postId: previousPostId,
          sort: 'top',
          limit: PITCH_LISTING_LIMIT,
          pageSize: PITCH_LISTING_PAGE_SIZE,
        }),
        {
          pageSize: PITCH_LISTING_PAGE_SIZE,
          limit: PITCH_LISTING_LIMIT,
          done: (page) => page.every((comment) => comment.score < MIN_PITCH_SCORE),
        }
      ),
      reddit.getAppUser(),
      redis.get(promptCommentKey(previousPostId)),
      reddit.getModerators({ subredditName, limit: MODERATOR_LISTING_LIMIT, pageSize: 100 }).all(),
      loadBannedWords(),
    ]);
    const repliesOf = async (commentId: string): Promise<PitchComment[]> =>
      (await reddit.getCommentById(T1(commentId)).then((comment) => comment.replies.all())).map(toPitchComment);
    // The listing holds top-level comments only, so a pitch written as a reply
    // to the pinned starter comment has to be read from that comment.
    // A starter comment a moderator deleted cannot be read, and that is no reason to fail the build,
    // so this read alone is allowed to come back empty.
    const underSticky = promptId?.startsWith('t1_')
      ? await repliesOf(promptId).catch((error) => {
          console.warn('the starter comment\'s replies could not be read', error);
          return [];
        })
      : [];
    // Pitches that could not be judged because a read failed. One of them may be the day's pitch.
    let unreadable = 0;
    const selected = await pickApprovedPitches({
      onUnreadable: () => { unreadable += 1; },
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
    // A pitch skipped for a failed read looks the same as one nobody approved, and the battles are
    // fixed once built. Early in the window the build fails and retries; after it, what was read
    // is used.
    if (unreadable > 0 && pitchReadIsStrict(day)) {
      throw new Error(`${unreadable} pitch candidate${unreadable === 1 ? '' : 's'} could not be read`);
    }
    return selected.map(({ pitch, comment }) => ({
      ...pitch,
      author: comment.authorName,
      commentId: comment.id,
      sourcePostId: previousPostId,
    }));
  } catch (error) {
    console.error('findCommunityPitches failed', error);
    // Early in the window the build fails and retries; late in it, it goes ahead without a pitch.
    if (pitchReadIsStrict(day)) throw error;
    return [];
  }
};
