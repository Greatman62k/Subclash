import { redis } from '@devvit/web/server';
import type { T3 } from '@devvit/shared-types/tid.js';
import { gameDayFor } from '../../../shared/game';
import { editionUserKeys } from '../../privacy-utils';
import {
  POST_DATA_TTL_SECONDS,
  TEST_POST_TTL_SECONDS,
  USER_DATA_TTL_SECONDS,
  aggKey,
  aggVersionKey,
  appCreatedPostKey,
  ANNOUNCED_KEY,
  RECAP_PENDING_KEY,
  battlesKey,
  chartCountsKey,
  chartVotersKey,
  closedKey,
  commentedKey,
  dailyCreationKey,
  dayKey,
  finalizeCursorKey,
  finalizedKey,
  finalizedUsersKey,
  interactionGuardKey,
  pitchAuthorKey,
  pitchCommentTargetKey,
  pitchSourceCommentKey,
  pitchSourcePostKey,
  pitchTargetsKey,
  pitchCreditsKey,
  pitchedKey,
  scoreDistKey,
  postDeletedKey,
  postForDayKey,
  promptCommentKey,
  promptSuppressedKey,
  resultsKey,
  seedLockKey,
  takesGenerationKey,
  takesKey,
  takesRefreshKey,
  testPostKey,
  testStreakKey,
  userCommentRefKey,
  userCommentsKey,
} from './keys';

/** Narrows a stored post id to the t3_ id type the Reddit client expects. */
export const isPostId = (id: string): id is T3 => id.startsWith('t3_');

export const getDay = async (postId: string): Promise<number | null> => {
  const raw = await redis.get(dayKey(postId));
  if (raw === undefined || raw === null || raw.trim() === '') {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

export const isTestPost = async (postId: string): Promise<boolean> =>
  (await redis.get(testPostKey(postId))) === '1';

/** Remember an intentional prompt deletion for the lifetime of a live post. */
export const suppressPromptCreation = async (postId: string): Promise<void> => {
  const key = promptSuppressedKey(postId);
  await redis.set(key, '1');
  if (await isTestPost(postId)) await redis.expire(key, TEST_POST_TTL_SECONDS);
};

/**
 * The rule that closes an edition, given what is already known: its day and
 * the value of its closed marker. Closed by the date boundary (any day but
 * today), or early by the marker finalization sets. The one place the rule is
 * written, so a caller that read the marker alongside other things and one
 * that reads it alone cannot disagree.
 */
export const isClosedOn = (day: number, marker: string | null | undefined): boolean =>
  day !== gameDayFor(new Date()) || (marker !== null && marker !== undefined);

/** An edition is closed by its date boundary or by explicit finalization. */
export const isPostClosed = async (postId: string, day: number): Promise<boolean> => {
  // A past edition is closed whatever its marker says, so the read is skipped.
  if (isClosedOn(day, undefined)) return true;
  return isClosedOn(day, await redis.get(closedKey(postId)));
};

/**
 * Keep official edition snapshots permanently so an old post can never be
 * silently reseeded with today's Reddit data. Anonymous aggregates are kept six
 * months; they are created after this runs, so the first play and the
 * aggregate migration set their lifetime (see aggregateRetentionSeconds).
 * Per-player answers and interaction details expire within 30 days. Test
 * editions are fully disposable and expire after 30 days.
 */
export const expirePostData = async (postId: string): Promise<void> => {
  const test = await isTestPost(postId);
  const userKeys = [
    resultsKey(postId), commentedKey(postId), pitchedKey(postId),
    chartVotersKey(postId), finalizedUsersKey(postId), finalizeCursorKey(postId),
  ];
  const aggregateKeys = [aggKey(postId), aggVersionKey(postId), scoreDistKey(postId), chartCountsKey(postId)];
  const metadataKeys = [takesKey(postId), promptCommentKey(postId)];
  const identityKeys = [pitchAuthorKey(postId)];
  const testKeys = [battlesKey(postId), dayKey(postId), appCreatedPostKey(postId), testPostKey(postId), finalizedKey(postId), closedKey(postId)];
  const operations = test
    ? [...userKeys, ...aggregateKeys, ...metadataKeys, ...identityKeys, ...testKeys].map((key) => redis.expire(key, TEST_POST_TTL_SECONDS))
    : [
        ...userKeys.map((key) => redis.expire(key, USER_DATA_TTL_SECONDS)),
        ...aggregateKeys.map((key) => redis.expire(key, POST_DATA_TTL_SECONDS)),
        ...metadataKeys.map((key) => redis.expire(key, POST_DATA_TTL_SECONDS)),
        ...identityKeys.map((key) => redis.expire(key, USER_DATA_TTL_SECONDS)),
      ];
  await Promise.all(operations);
};

/** True only for a post whose app-owned metadata is present. */
export const isAppOwnedPost = async (postId: string): Promise<boolean> => {
  if (!isPostId(postId)) return false;
  if (await redis.get(appCreatedPostKey(postId)) === '1') return true;
  // Backward compatibility for editions created before the explicit marker.
  return (await getDay(postId)) !== null && (await redis.get(battlesKey(postId))) !== null;
};

/** Keys deleted per command, and how many players one `hScan` page asks for. */
const PURGE_DELETE_CHUNK = 100;
const PURGE_SCAN_COUNT = 200;

/** Deletes keys in bounded commands run side by side: one page of players, never all of them at once. */
const deleteKeys = async (keys: string[]): Promise<void> => {
  const commands: Promise<void>[] = [];
  for (let i = 0; i < keys.length; i += PURGE_DELETE_CHUNK) {
    commands.push(redis.del(...keys.slice(i, i + PURGE_DELETE_CHUNK)));
  }
  await Promise.all(commands);
};

/** Walks a hash's field names a page at a time, so a huge hash is never read whole. */
const forEachFieldPage = async (key: string, handle: (fields: string[]) => Promise<void>): Promise<void> => {
  let cursor = 0;
  do {
    const page = await redis.hScan(key, cursor, undefined, PURGE_SCAN_COUNT);
    if (page.fieldValues.length > 0) await handle(page.fieldValues.map(({ field }) => field));
    cursor = page.cursor;
  } while (cursor !== 0);
};

/**
 * Remove all content records belonging to a deleted SubClash edition.
 * Called only after isAppOwnedPost has positively identified the post.
 */
export const purgeAppPostData = async (postId: string): Promise<void> => {
  const day = await getDay(postId);
  const [storedBattles, sourceCommentId, sourcePostId, testPost] = await Promise.all([
    redis.get(battlesKey(postId)),
    redis.get(pitchSourceCommentKey(postId)),
    redis.get(pitchSourcePostKey(postId)),
    isTestPost(postId),
  ]);
  await forEachFieldPage(userCommentsKey(postId), (commentIds) =>
    deleteKeys(commentIds.map((commentId) => userCommentRefKey(commentId)))
  );

  // Remove only the per-player records that belong to this edition. A player's
  // all-time bests (`user:<n>:best`) and cross-edition streak
  // (`user:<n>:streak`) span many editions and must survive the deletion of
  // any single one; they expire on their own 30-day TTL. The plays hash is
  // read a page at a time: it holds every player and can be huge.
  await forEachFieldPage(resultsKey(postId), (usernames) =>
    deleteKeys([
      ...editionUserKeys(postId, usernames, testStreakKey),
      ...usernames.flatMap((username) => [
        interactionGuardKey(commentedKey(postId), username),
        interactionGuardKey(pitchedKey(postId), username),
      ]),
    ])
  );

  // A player can place on the chart without a stored play, so the per-player
  // chart guard keys are found from the chart's own voters hash.
  const votersKey = chartVotersKey(postId);
  await forEachFieldPage(votersKey, (usernames) =>
    deleteKeys(usernames.map((username) => interactionGuardKey(votersKey, username)))
  );

  if (sourceCommentId) {
    await redis.del(pitchCommentTargetKey(sourceCommentId));
    if (sourcePostId) await redis.hDel(pitchTargetsKey(sourcePostId), [sourceCommentId]);
  }
  if (storedBattles) {
    try {
      const parsed: unknown = JSON.parse(storedBattles);
      if (Array.isArray(parsed)) {
        for (const battle of parsed) {
          if (typeof battle === 'object' && battle !== null) {
            const id = Reflect.get(battle, 'pitchCommentId');
            if (typeof id === 'string') await redis.del(pitchCommentTargetKey(id));
          }
        }
      }
    } catch { /* corrupt metadata is removed below */ }
  }

  const keys = [
    appCreatedPostKey(postId), dayKey(postId), battlesKey(postId), aggKey(postId), aggVersionKey(postId), scoreDistKey(postId),
    resultsKey(postId), commentedKey(postId), pitchedKey(postId), chartCountsKey(postId),
    chartVotersKey(postId), takesKey(postId), takesGenerationKey(postId), takesRefreshKey(postId),
    promptCommentKey(postId), promptSuppressedKey(postId), pitchAuthorKey(postId), pitchSourceCommentKey(postId), pitchSourcePostKey(postId), userCommentsKey(postId), pitchTargetsKey(postId), pitchCreditsKey(postId),
    testPostKey(postId), finalizedKey(postId), finalizedUsersKey(postId), finalizeCursorKey(postId), closedKey(postId),
    seedLockKey(postId),
  ];
  await deleteKeys(keys);

  if (day !== null) {
    const index = postForDayKey(day);
    if (await redis.hGet(index, 'id') === postId) await redis.hDel(index, ['id']);
    if (!testPost) {
      // Keep a minimal completed tombstone so the scheduler does not recreate
      // a deleted live edition. Preserve no battle or pitch content.
      const creationKey = dailyCreationKey(day);
      const raw = await redis.get(creationKey);
      let belongsToDeletedPost = false;
      try {
        const state: unknown = raw ? JSON.parse(raw) : null;
        belongsToDeletedPost = typeof state === 'object' && state !== null && Reflect.get(state, 'postId') === postId;
      } catch { /* malformed state is not assumed to belong to this post */ }
      if (belongsToDeletedPost) {
        await redis.set(creationKey, JSON.stringify({ status: 'complete', owner: 'deleted', updatedAt: Date.now() }));
        await redis.expire(creationKey, 60 * 60 * 24 * 400);
      }
      await redis.hDel(RECAP_PENDING_KEY, [String(day)]);
    }
  }
  await redis.hDel(ANNOUNCED_KEY, [postId]);
  // A short tombstone prevents an in-flight creator from restoring metadata
  // after the asynchronous deletion trigger has completed.
  await redis.set(postDeletedKey(postId), '1');
  await redis.expire(postDeletedKey(postId), USER_DATA_TTL_SECONDS);
};
