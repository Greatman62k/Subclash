import { reddit } from '@devvit/web/server';
import type { T5 } from '@devvit/shared-types/tid.js';
import { parseMetricId, statValue } from '../../../shared/game';
import type { MetricId, PostRef, PostStat, Window } from '../../../shared/game';
import { safeIconUrl } from '../../icons';

const TITLE_MAX = 140;
const POSTS_PER_FIGHTER = 10;

/** A community as read from the Reddit API. */
export type Fighter = {
  /** The name as Reddit spells it. */
  name: string;
  /** Reddit community id, used to fetch an icon only after a matchup is selected. */
  id: T5 | undefined;
  /** Null when Reddit doesn't report a member count. */
  subscribers: number | null;
  /** The top-posts window these numbers were read for. */
  window: Window;
  /**
   * The eligible (not NSFW) top posts of that window, up to 10. Every post
   * stat is computed from this list, so it may be empty for a quiet community.
   * Each keeps its full title, for the word count; the title is only counted,
   * never shown (`top` is the clipped one that can be shown).
   */
  posts: PostStat[];
  /** Whole days since the community was created. Null when Reddit does not say. */
  ageDays?: number | null;
  /** Users online when it was read. Null when Reddit does not say, or says 0 or less. */
  active?: number | null;
  /** The best of those posts, or null when there are none. */
  top: PostRef | null;
  /** The community's icon, when Reddit has one on a Reddit image host. */
  icon?: string;
};

const MS_PER_DAY = 86_400_000;

/**
 * Days between a date and `now`: whole days (`places` 0) or to one decimal
 * (`places` 1). Null when there is no usable date or it is in the future, so
 * a bad value makes a stat missing instead of a wrong number.
 */
export const daysSince = (created: unknown, now: number, places: 0 | 1): number | null => {
  const time =
    created instanceof Date || typeof created === 'number' || typeof created === 'string'
      ? new Date(created).getTime()
      : Number.NaN;
  if (!Number.isFinite(time) || time > now) {
    return null;
  }
  const days = (now - time) / MS_PER_DAY;
  return places === 0 ? Math.floor(days) : Math.round(days * 10) / 10;
};

const clip = (text: string): string =>
  text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1)}…` : text;

/**
 * The community's icon through `getSubredditStyles`. Best effort: a community
 * without an icon, or a styles read that fails, just has no icon and the game
 * shows its initial instead. It never makes a community unreadable.
 */
export const loadIcon = async (id: T5 | undefined): Promise<string | undefined> => {
  if (!id) {
    return undefined;
  }
  try {
    const styles = await reddit.getSubredditStyles(id);
    return safeIconUrl(styles.icon);
  } catch (error) {
    console.error('loadIcon failed', error);
    return undefined;
  }
};

/**
 * Reads one community for one window. Null when it can't fight at all
 * (missing, private, NSFW, quarantined, or the API failed). A community with
 * no posts in the window is still a fighter with an empty `posts` list: it can
 * be judged on members, and a post stat just comes out missing.
 */
export const loadFighter = async (name: string, window: Window = 'week'): Promise<Fighter | null> => {
  try {
    const info = await reddit.getSubredditInfoByName(name);
    if (info.isNsfw === true || info.isQuarantined === true) {
      return null;
    }
    if (info.type !== 'public') {
      return null;
    }
    const subscribers = info.subscribersCount;
    const now = Date.now();
    const ageDays = daysSince(info.createdAt, now, 0);
    const active =
      typeof info.activeCount === 'number' && info.activeCount > 0 ? info.activeCount : null;

    // Icons are not needed to judge a candidate. Fetching them here caused a
    // styles API call for every rejected pairing; selected battles enrich them later.
    const posts = await reddit.getTopPosts({
      subredditName: name,
      timeframe: window,
      limit: POSTS_PER_FIGHTER,
      pageSize: POSTS_PER_FIGHTER,
    }).all() as {
      nsfw?: boolean;
      score: number;
      title: string;
      numberOfComments: number;
      permalink: string;
      createdAt?: Date;
    }[];
    const safe = posts.filter((post) => !post.nsfw);
    const best = safe.reduce<(typeof safe)[number] | null>(
      (top, post) => (top === null || post.score > top.score ? post : top),
      null
    );
    const fighter: Fighter = {
      name: info.name ? info.name : name,
      id: info.id,
      subscribers:
        subscribers !== undefined && subscribers > 0 ? subscribers : null,
      window,
      ageDays,
      active,
      posts: safe.map((post) => {
        const age = daysSince(post.createdAt, now, 1);
        return {
          score: post.score,
          comments: post.numberOfComments,
          title: post.title,
          ...(age !== null ? { ageDays: age } : {}),
        };
      }),
      top: best
        ? {
            title: clip(best.title),
            score: best.score,
            comments: best.numberOfComments,
            url: `https://www.reddit.com${best.permalink}`,
          }
        : null,
    };
    return fighter;
  } catch (error) {
    console.error(`loadFighter ${name} failed; no cached statistics will be substituted`, error);
    return null;
  }
};

/** The number a metric gives this community, or null when it is missing. */
export const statFor = (fighter: Fighter, metric: MetricId): number | null => {
  const judge = parseMetricId(metric);
  return judge ? statValue(judge, fighter) : null;
};
