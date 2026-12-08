import { reddit } from '@devvit/web/server';
import type { Metric } from '../../../shared/game';
import type { BattleDef } from '../../content';
import { closestInSize, isBlowout, orderForDay } from '../../pairing';
import { makeBattle } from './battle';
import { loadFighter } from './fighter';
import type { Fighter } from './fighter';

/** How many posts of the front page to read when looking for communities. */
const FRONT_PAGE_POSTS = 60;

/** How many distinct front-page communities to read the stats of. */
export const TRENDING_POOL = 10;

/** The slice of a front-page post that trending discovery reads. */
type FrontPagePost = { subredditName?: string | undefined; nsfw?: boolean | undefined };
export type FrontPageReader = () => Promise<readonly FrontPagePost[]>;

const readFrontPage: FrontPageReader = () =>
  reddit
    .getHotPosts({
      subredditName: 'popular',
      limit: FRONT_PAGE_POSTS,
      pageSize: FRONT_PAGE_POSTS,
    })
    .all();

/**
 * Discovers a fight from Reddit itself. Reads the front page (r/popular), takes
 * the distinct safe-for-work communities on it, reads each one's stats, and
 * pairs the two closest in size, so the fight is a close one. Nobody curated
 * these two: Reddit's front page chose them today.
 *
 * `exclude` holds the lowercase names already fighting today. Returns null,
 * never throws, when the front page can't be read or has no usable pair; the
 * caller fills the slot with another rivalry.
 */
export const discoverTrending = async (
  day: number,
  exclude: ReadonlySet<string>,
  loader: (name: string) => Promise<Fighter | null> = loadFighter,
  hotPosts: FrontPageReader = readFrontPage
): Promise<BattleDef | null> => {
  try {
    const posts = await hotPosts();

    const names: string[] = [];
    const seen = new Set<string>();
    for (const post of posts) {
      const name = post.subredditName;
      if (post.nsfw || !name) {
        continue;
      }
      const lower = name.toLowerCase();
      if (seen.has(lower) || exclude.has(lower)) {
        continue;
      }
      seen.add(lower);
      names.push(name);
      if (names.length >= TRENDING_POOL) {
        break;
      }
    }

    const read = await Promise.all(names.map((name) => loader(name)));
    // Trending is judged on post stats, so a community with no posts this week is skipped.
    const fighters = read.filter((f): f is Fighter => f !== null && f.posts.length > 0);
    const pair = closestInSize(fighters);
    if (!pair) {
      return null;
    }
    const [fa, fb] = orderForDay(pair, day);
    // Net Reddit score on the week's best post and comment buzz both depend on the
    // week, not on size, so they swing. Alternate to keep days varied.
    const metric: Metric = day % 2 === 0 ? 'topScore' : 'buzz';
    const other: Metric = metric === 'topScore' ? 'buzz' : 'topScore';
    const judgedOn = (stat: Metric): BattleDef | null =>
      makeBattle(fa, fb, { a: fa.name, b: fb.name, metric: stat, seed: 50 });
    // Both are in-memory arithmetic on the numbers already read, so asking for
    // both costs nothing. A tie on one stat (makeBattle gives null) says nothing
    // about the other, so the pair is only dropped when both stats tie.
    const primary = judgedOn(metric);
    const secondary = judgedOn(other);
    let battle = primary ?? secondary;
    // If today's stat makes this pair a blowout, the other one may not.
    if (primary && isBlowout(primary) && secondary && !isBlowout(secondary)) {
      battle = secondary;
    }
    if (!battle) {
      return null;
    }
    battle.kind = 'trending';
    // Front-page communities are not curated: no headlines or post titles from
    // them are quoted or linked, only the community names and the numbers.
    battle.topA = null;
    battle.topB = null;
    battle.lore = 'Both are on the front page today.';
    return battle;
  } catch (error) {
    console.error('discoverTrending failed', error);
    return null;
  }
};
