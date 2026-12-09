import { context, reddit, redis } from '@devvit/web/server';
import {
  APP_NAME,
  BATTLES_PER_DAY,
  editionFor,
  gameDayFor,
} from '../../../shared/game';
import { postDeletedKey } from '../hive';
import { buildBattles } from '../reddit-data';
import { findCommunityPitches } from './community-pitch';
import { claimDailyCreation, updateOwnedDailyState } from './daily-state';
import { findExistingDailyPost, findRecordedDailyPost } from './existing-post';
import { learnFromBattles } from '../communities';
import { savePostMetadata } from './metadata';
import { PitchSourceRemovedError } from './pitch-link';
import { ensureStarterComment } from './starter-comment';

/** What `createPost` reads Reddit with. Tests pass their own; the app uses the real ones. */
export type CreatePostDeps = {
  findPitches?: typeof findCommunityPitches;
  build?: typeof buildBattles;
};

/**
 * Creates the current edition only. Daily creation uses a recoverable lease:
 * prepared battle data survives a crash, and the id of the post is recorded the moment Reddit
 * returns it. A retry reads that post by id, or, when a crash came before the id was written,
 * searches Reddit for a post already submitted, before attempting another submission.
 */
export const createPost = async (testPost = false, deps: CreatePostDeps = {}) => {
  const now = new Date();
  // The live edition is the one `gameDayFor` names: before POST_HOUR_UTC that is still yesterday's.
  // No hour check here, so a post that failed all afternoon is still retried after midnight, and an
  // install before the post time gets the live edition at once. A complete day is a cheap no-op.
  const day = gameDayFor(now);
  if (day < 0) return null;
  const owner = testPost ? `test-${Date.now()}-${Math.random().toString(36).slice(2)}` : null;
  const claim = testPost ? null : await claimDailyCreation(day);
  if (!testPost && !claim) return null;
  const claimOwner = owner ?? claim!.owner;
  let battles = claim?.previous?.battles;
  // The post this edition already has, once known: recorded by an earlier attempt, found by a
  // search, or submitted by this one. A failure keeps it in the day's state.
  let knownPostId: string | null = claim?.previous?.postId ?? null;
  try {
    if (!battles || battles.length !== BATTLES_PER_DAY) {
      const pitches = await (deps.findPitches ?? findCommunityPitches)(day);
      battles = await (deps.build ?? buildBattles)(day, pitches);
      if (battles.length !== BATTLES_PER_DAY) {
        throw new Error(`Only ${battles.length} of ${BATTLES_PER_DAY} battles could be built from the Reddit API`);
      }
    }

    const titlePrefix = `${APP_NAME} #${editionFor(day)}:`;
    if (!testPost && claim?.previous?.status === 'prepared') {
      // A post recorded by an earlier attempt is read by id, which also finds one that has since been
      // removed. Without one (a crash before it was recorded) the subreddit's list is searched.
      const recorded = claim.previous.postId ? await findRecordedDailyPost(claim.previous.postId) : null;
      const existing = recorded ?? await findExistingDailyPost(day);
      if (existing) {
        knownPostId = existing.id;
        await savePostMetadata(existing, day, battles, false);
        if (await redis.get(postDeletedKey(existing.id)) === '1') {
          // A deleted post is final, as on every other path: without this the next run would find
          // nothing to adopt and submit a new post in its place.
          await updateOwnedDailyState(day, claimOwner, { status: 'complete', owner: 'deleted', updatedAt: Date.now() });
          return null;
        }
        await ensureStarterComment(existing.id, battles);
        if (await redis.get(postDeletedKey(existing.id)) === '1') {
          await updateOwnedDailyState(day, claimOwner, { status: 'complete', owner: 'deleted', updatedAt: Date.now() });
          return null;
        }
        await updateOwnedDailyState(day, claimOwner, {
          status: 'complete', owner: claimOwner, updatedAt: Date.now(), battles, postId: existing.id,
        });
        await learnFromBattles(battles);
        return existing;
      }
    }

    if (!testPost) {
      const prepared = await updateOwnedDailyState(day, claimOwner, {
        status: 'prepared', owner: claimOwner, updatedAt: Date.now(), battles,
      });
      if (!prepared) throw new Error('Daily post lease was lost before submission');
    }

    const lead = battles[0];
    const subredditName = context.subredditName;
    if (!subredditName) throw new Error('Cannot create the daily post without a subreddit context');
    const post = await reddit.submitCustomPost({
      title: `${testPost ? '[TEST] ' : ''}${titlePrefix} ${lead?.a} vs ${lead?.b}, and ${BATTLES_PER_DAY - 1} more battles. Who wins?`,
      subredditName,
      entry: 'default',
      textFallback: {
        text: [
          `# ${APP_NAME} #${editionFor(day)}`,
          '',
          `Today's edition has ${BATTLES_PER_DAY} community matchups. For each battle, pick the community that leads on the displayed Reddit statistic and estimate how the player crowd will split.`,
          '',
          'Open the interactive post to lock in your three picks and see the score breakdown. The underlying community statistics are snapshotted when this edition is created.',
          '',
          'After playing, you may optionally share your result or add a pitch for a future rivalry. These actions are separate from gameplay and are never required.',
        ].join('\n'),
      },
    });
    knownPostId = post.id;
    // Record the id before anything else can fail, so a retry reads this post by id rather than
    // searching for it. Best effort: a crash before it lands is still covered by the search.
    if (!testPost) {
      await updateOwnedDailyState(day, claimOwner, {
        status: 'prepared', owner: claimOwner, updatedAt: Date.now(), battles, postId: post.id,
      }).catch(() => false);
    }
    await savePostMetadata(post, day, battles, testPost);
    if (await redis.get(postDeletedKey(post.id)) === '1') {
      if (!testPost) await updateOwnedDailyState(day, claimOwner, { status: 'complete', owner: 'deleted', updatedAt: Date.now() });
      return null;
    }
    // Do not mark the edition complete until its sticky starter comment exists.
    // If Reddit created the post but comment creation failed, the prepared
    // state lets the next cron run find the same post and retry this step.
    await ensureStarterComment(post.id, battles);
    if (await redis.get(postDeletedKey(post.id)) === '1') {
      if (!testPost) await updateOwnedDailyState(day, claimOwner, { status: 'complete', owner: 'deleted', updatedAt: Date.now() });
      return null;
    }
    if (!testPost) {
      await updateOwnedDailyState(day, claimOwner, {
        status: 'complete', owner: claimOwner, updatedAt: Date.now(), battles, postId: post.id,
      });
      await learnFromBattles(battles);
    }
    return post;
  } catch (error) {
    if (error instanceof PitchSourceRemovedError) {
      await updateOwnedDailyState(day, claimOwner, { status: 'pending', owner: claimOwner, updatedAt: Date.now() }).catch(() => false);
      return null;
    }
    if (!testPost && knownPostId && await redis.get(postDeletedKey(knownPostId)) === '1') {
      await updateOwnedDailyState(day, claimOwner, { status: 'complete', owner: 'deleted', updatedAt: Date.now() }).catch(() => false);
      return null;
    }
    if (!testPost) {
      // Keep the exact battle snapshot after any failure. In particular, a
      // retry may be failing while searching for a post created by an earlier
      // attempt; discarding this snapshot would make recovery inconsistent.
      await updateOwnedDailyState(day, claimOwner, {
        status: battles?.length === BATTLES_PER_DAY ? 'prepared' : 'pending',
        owner: claimOwner,
        updatedAt: Date.now(),
        ...(battles?.length === BATTLES_PER_DAY ? { battles } : {}),
        ...(battles?.length === BATTLES_PER_DAY && knownPostId ? { postId: knownPostId } : {}),
      }).catch(() => false);
    }
    // The next scheduled run searches Reddit for a post that may already have
    // been submitted before retrying the external side effect.
    throw error;
  }
};
