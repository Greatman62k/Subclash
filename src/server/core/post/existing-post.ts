import { context, reddit } from '@devvit/web/server';
import { T3 } from '@devvit/shared-types/tid.js';
import { APP_NAME, LEGACY_APP_NAMES, editionFor } from '../../../shared/game';
import { readListingPages } from '../../listing-utils';
import { editionNotBeforeMs } from './edition-time';

export { editionNotBeforeMs };

/** The most posts read when looking for an edition's post, and how many each request fetches. */
export const EXISTING_POST_SCAN_LIMIT = 1000;
export const EXISTING_POST_SCAN_PAGE_SIZE = 100;

/**
 * Reads the post whose id the daily state recorded the moment it was submitted. This is exact and
 * one request, and it finds the post whatever has happened to it since: a post that moderators
 * removed, or one its author deleted, is missing from the subreddit's newest-first list but is still
 * here. Returns null when the post cannot be read, so the caller falls back to the scan.
 */
export const findRecordedDailyPost = async (postId: string) => {
  try {
    return await reddit.getPostById(T3(postId));
  } catch (error) {
    console.warn(`recorded daily post ${postId} could not be read, scanning the subreddit instead`, error);
    return null;
  }
};

/**
 * Looks in the subreddit for the post this app already submitted for `day`, so a retry after a crash
 * does not submit a second one. The newest posts are read a page at a time and the read stops as
 * soon as the post is found, or a page reaches posts from before the edition could exist: nothing
 * older can be it, so the posts that follow need not be read. A retry shortly after the post time
 * therefore reads one or two pages, not the whole of `EXISTING_POST_SCAN_LIMIT`.
 *
 * The subreddit's own newest-first listing is the one read, not the app account's profile: a profile
 * lists the app's posts in every subreddit it is installed in, and whether it is visible is out of
 * the app's hands. A read that fails throws, so the caller keeps the day's snapshot and retries.
 */
export const findExistingDailyPost = async (day: number) => {
  const subredditName = context.subredditName;
  if (!subredditName) return null;
  const prefixes = [APP_NAME, ...LEGACY_APP_NAMES].map((name) => `${name} #${editionFor(day)}:`);
  const notBefore = editionNotBeforeMs(day);
  const listing = reddit.getNewPosts({
    subredditName,
    limit: EXISTING_POST_SCAN_LIMIT,
    pageSize: EXISTING_POST_SCAN_PAGE_SIZE,
  });
  const appUserPromise = reddit.getAppUser();
  const isOurs = (post: { authorName: string; title: string }, username: string | undefined): boolean =>
    post.authorName === username && prefixes.some((prefix) => post.title.startsWith(prefix));
  // Reading the first page and looking the app account up run side by side; the lookup is awaited
  // only when a page has to be judged.
  const [posts, appUser] = await Promise.all([
    readListingPages(listing, {
      pageSize: EXISTING_POST_SCAN_PAGE_SIZE,
      limit: EXISTING_POST_SCAN_LIMIT,
      done: async (page) => {
        const username = (await appUserPromise)?.username;
        return page.some((post) => isOurs(post, username) || post.createdAt.getTime() < notBefore);
      },
    }),
    appUserPromise,
  ]);
  return posts.find((post) => isOurs(post, appUser?.username)) ?? null;
};
