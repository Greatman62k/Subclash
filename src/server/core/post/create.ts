import { context, reddit, redis } from '@devvit/web/server';
import {
  APP_NAME,
  BATTLES_PER_DAY,
  LEGACY_APP_NAMES,
  POST_HOUR_UTC,
  editionFor,
  gameDayFor,
} from '../../../shared/game';
import { postDeletedKey } from '../hive';
import { buildBattles } from '../reddit-data';
import { findCommunityPitches } from './community-pitch';
import { claimDailyCreation, updateOwnedDailyState } from './daily-state';
import { learnFromBattles } from '../communities';
import { savePostMetadata } from './metadata';
import { PitchSourceRemovedError } from './pitch-link';
import { ensureStarterComment } from './starter-comment';

const findExistingDailyPost = async (day: number) => {
  const subredditName = context.subredditName;
  if (!subredditName) return null;
  const prefixes = [APP_NAME, ...LEGACY_APP_NAMES].map((name) => `${name} #${editionFor(day)}:`);
  const [posts, appUser] = await Promise.all([
    reddit.getNewPosts({ subredditName, limit: 1000, pageSize: 100 }).all(),
    reddit.getAppUser(),
  ]);
  return posts.find((post) =>
    post.authorName === appUser?.username && prefixes.some((prefix) => post.title.startsWith(prefix))
  ) ?? null;
};

/**
 * Creates the current edition only. Daily creation uses a recoverable lease:
 * prepared battle data survives a crash, and a retry searches Reddit for a
 * post already submitted before attempting another submission.
 */
export const createPost = async (testPost = false) => {
  const now = new Date();
  if (!testPost && now.getUTCHours() < POST_HOUR_UTC) return null;
  const day = gameDayFor(now);
  if (day < 0) return null;
  const owner = testPost ? `test-${Date.now()}-${Math.random().toString(36).slice(2)}` : null;
  const claim = testPost ? null : await claimDailyCreation(day);
  if (!testPost && !claim) return null;
  const claimOwner = owner ?? claim!.owner;
  let battles = claim?.previous?.battles;
  let submittedPostId: string | null = null;
  try {
    if (!battles || battles.length !== BATTLES_PER_DAY) {
      const pitches = await findCommunityPitches(day);
      battles = await buildBattles(day, pitches);
      if (battles.length !== BATTLES_PER_DAY) {
        throw new Error(`Only ${battles.length} of ${BATTLES_PER_DAY} battles could be built from the Reddit API`);
      }
    }

    const titlePrefix = `${APP_NAME} #${editionFor(day)}:`;
    if (!testPost && claim?.previous?.status === 'prepared') {
      const existing = await findExistingDailyPost(day);
      if (existing) {
        await savePostMetadata(existing, day, battles, false);
        if (await redis.get(postDeletedKey(existing.id)) === '1') return null;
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
    submittedPostId = post.id;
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
    if (!testPost && submittedPostId && await redis.get(postDeletedKey(submittedPostId)) === '1') {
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
      }).catch(() => false);
    }
    // The next scheduled run searches Reddit for a post that may already have
    // been submitted before retrying the external side effect.
    throw error;
  }
};
