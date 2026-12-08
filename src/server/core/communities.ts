import { reddit, redis } from '@devvit/web/server';
import type { CommunityCheck } from '../../shared/game';
import { cleanSubName } from '../../shared/game';
import { dedupeNames, learnOnce, lookupCommunity, pitchesToLearn, takeSlot } from '../communities-utils';
import type { StoredCheck } from '../communities-utils';

const checkKey = (name: string): string => `community:check:${name.toLowerCase()}`;
const LEARNED_KEY = 'community:learned';
/** How many learned names are kept, and how many are sent to a player. */
const LEARNED_KEPT = 300;
const LEARNED_SHOWN = 100;
const OK_TTL_S = 60 * 60 * 24;
const BAD_TTL_S = 60 * 10;
const CHECKS_PER_MINUTE = 20;

type Stored = StoredCheck;

const readStored = async (name: string): Promise<Stored | null> => {
  try {
    const raw = await redis.get(checkKey(name));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { name: canonical, ok, reason } = value as Record<string, unknown>;
    if (typeof canonical !== 'string' || typeof ok !== 'boolean') return null;
    return reason === 'not_found' || reason === 'private' || reason === 'nsfw'
      ? { name: canonical, ok, reason }
      : { name: canonical, ok };
  } catch {
    return null;
  }
};

/** At most a few checks a minute per player, so typing can never hammer Reddit. */
export const allowCheck = (username: string): Promise<boolean> =>
  takeSlot(redis, `community:rl:${username.toLowerCase()}`, CHECKS_PER_MINUTE, 60);

/**
 * Can this community fight? One Reddit read per new name; answers are cached in
 * Redis (a day when eligible, ten minutes when Reddit said it can't fight or
 * doesn't exist, in case it was a typo).
 *
 * Returns null for something that is not a subreddit name at all, and
 * 'unavailable' when Reddit could not be asked. That is not an answer about the
 * community, so it is never cached and never shown as "not found": the form lets
 * the pitch through and the server checks again when it is posted.
 */
export const checkCommunity = async (raw: string): Promise<CommunityCheck | 'unavailable' | null> => {
  const name = cleanSubName(raw);
  if (!name) return null;
  const cached = await readStored(name);
  if (cached) return { status: 'success', ...cached };
  const stored = await lookupCommunity(name, (n) => reddit.getSubredditInfoByName(n));
  if (stored === 'unavailable') return 'unavailable';
  try {
    await redis.set(checkKey(name), JSON.stringify(stored), {
      expiration: new Date(Date.now() + (stored.ok ? OK_TTL_S : BAD_TTL_S) * 1000),
    });
  } catch (error) {
    console.error('community cache write failed', error);
  }
  return { status: 'success', ...stored };
};

const COUNTED_KEY = 'community:learned-from';
const COUNTED_TTL_S = 60 * 60 * 24 * 90;

/**
 * Teaches the suggestion chips from the pitches that fought. Called once the
 * edition's post exists, with its battles: only a battle built from a pitch a
 * moderator approved (it carries that pitch's comment id) counts, and both its
 * communities were read as public and safe for work when it was built. Nothing
 * is learned when a pitch is posted, because until a moderator approves it
 * the name would reach every player's chips. A comment is counted once, however
 * often this runs for the same battles (a retried daily build runs it again).
 */
export const learnFromBattles = async (
  battles: readonly { a: string; b: string; kind?: string | undefined; pitchCommentId?: string | undefined }[]
): Promise<void> => {
  for (const { commentId, names } of pitchesToLearn(battles)) {
    try {
      await learnOnce(redis, { learned: LEARNED_KEY, counted: COUNTED_KEY }, commentId, names, LEARNED_KEPT, COUNTED_TTL_S);
    } catch (error) {
      console.error('learnFromBattles failed', error);
    }
  }
};

export const learnedCommunities = async (): Promise<string[]> => {
  try {
    const rows = await redis.zRange(LEARNED_KEY, 0, LEARNED_SHOWN - 1, { by: 'rank', reverse: true });
    return dedupeNames(rows.map((row) => row.member), LEARNED_SHOWN);
  } catch (error) {
    console.error('learnedCommunities failed', error);
    return [];
  }
};
