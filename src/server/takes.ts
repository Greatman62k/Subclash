// Pure helper that turns a post's comments into its top hot takes. No Devvit
// imports, so it is unit tested directly.
import type { Take } from '../shared/game';
import { TAKES_SHOWN, extractTake } from '../shared/game';

/** The fields of a Reddit comment this needs. */
export type RawComment = {
  id: string;
  authorName: string;
  body: string;
  score: number;
  permalink: string;
  parentId: string;
  removed: boolean;
  /** Reddit-marked spam is never surfaced as a game take. */
  spam: boolean;
  /** Stickied or distinguished: the app's and moderators' comments. */
  distinguished: boolean;
};

type PickOptions = {
  /** The pinned starter comment that every result comment is a reply to. */
  parentId: string;
  /**
   * Ids of the comments the app itself recorded as posted through SubClash.
   * Anything else is ignored, including a hand-typed lookalike result comment.
   */
  postedThroughGame: ReadonlySet<string>;
  /** The app's own account, whose comments are never takes. */
  appUser?: string | undefined;
  limit?: number;
};

const linkTo = (permalink: string): string | null => {
  try {
    const url = new URL(permalink, 'https://www.reddit.com');
    if (url.protocol !== 'https:' || !['reddit.com', 'www.reddit.com'].includes(url.hostname)) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
};

/**
 * The best takes on a post, highest score first.
 *
 * Only direct replies to the pinned starter comment that the app recorded as
 * posted through the game count (replies to those are arguments, not takes). Removed, deleted, stickied and the app's
 * own comments are skipped, and so is anything with a score under 1. Each
 * author appears once, with their best-scoring take.
 */
export const pickTakes = (
  comments: RawComment[],
  { parentId, postedThroughGame, appUser, limit = TAKES_SHOWN }: PickOptions
): Take[] => {
  const best = new Map<string, Take>();
  for (const c of comments) {
    if (
      !postedThroughGame.has(c.id) ||
      c.parentId !== parentId ||
      c.removed ||
      c.spam ||
      c.distinguished ||
      c.authorName === '[deleted]' ||
      c.authorName === appUser ||
      c.score < 1
    ) {
      continue;
    }
    const text = extractTake(c.body);
    if (text === null) {
      continue;
    }
    const url = linkTo(c.permalink);
    if (!url) continue;
    const seen = best.get(c.authorName);
    if (!seen || c.score > seen.score) {
      best.set(c.authorName, {
        id: c.id,
        author: c.authorName,
        text,
        score: c.score,
        url,
      });
    }
  }
  return [...best.values()].sort((x, y) => y.score - x.score).slice(0, limit);
};
