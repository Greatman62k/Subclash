import type { CommunityReason } from '../shared/game';

/** Why a subreddit can't fight, or null when it can: public and safe for work. */
export const reasonFor = (info: {
  isNsfw?: boolean | null;
  isQuarantined?: boolean | null;
  type?: string | null;
}): CommunityReason | null => {
  if (info.isNsfw === true || info.isQuarantined === true) return 'nsfw';
  if (info.type !== 'public') return 'private';
  return null;
};

/** Keeps the most useful names: unique ignoring case, valid, at most `limit`. */
export const dedupeNames = (names: readonly string[], limit: number): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const key = name.toLowerCase();
    if (!/^[A-Za-z0-9_]{3,21}$/.test(name) || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= limit) break;
  }
  return out;
};

/**
 * True only when Reddit answered and said the community does not exist.
 * `getSubredditInfoByName` throws exactly this when the lookup comes back
 * empty. Every other failure (timeout, rate limit, Reddit having a bad minute)
 * says nothing about the community and must not be remembered as "not found".
 */
export const isNotFoundError = (error: unknown): boolean =>
  error instanceof Error && /subreddit info not found/i.test(error.message);

/** The slice of Redis a fixed-window counter needs. */
export type CounterStore = {
  incrBy(key: string, value: number): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  expireTime(key: string): Promise<number>;
};

/**
 * Counts one use against a fixed window and says whether it is within `limit`.
 *
 * The counter must always carry an expiry, or a player is locked out for good.
 * Setting it only when the count is 1 left a gap: a crash between the two calls
 * left a counter that never expires. So after every increment this asks for the
 * expiry and sets one if there is none (a negative answer). That also heals a
 * counter an earlier version left behind. A key that already has an expiry is
 * not touched, so the window is fixed, not sliding.
 */
export const takeSlot = async (
  store: CounterStore,
  key: string,
  limit: number,
  windowSeconds: number
): Promise<boolean> => {
  const count = await store.incrBy(key, 1);
  if ((await store.expireTime(key)) < 0) {
    await store.expire(key, windowSeconds);
  }
  return count <= limit;
};

/** What is kept about one checked name. */
export type StoredCheck = { name: string; ok: boolean; reason?: CommunityReason };

/**
 * Turns one Reddit read into an answer about a community. `'unavailable'` when
 * the read failed for any reason other than the community not existing: that
 * is no answer, so the caller must not cache it or show it as "not found".
 */
export const lookupCommunity = async (
  name: string,
  read: (name: string) => Promise<{
    name?: string | null;
    isNsfw?: boolean | null;
    isQuarantined?: boolean | null;
    type?: string | null;
  }>
): Promise<StoredCheck | 'unavailable'> => {
  try {
    const info = await read(name);
    const canonical = info.name ? info.name : name;
    const reason = reasonFor(info);
    return reason ? { name: canonical, ok: false, reason } : { name: canonical, ok: true };
  } catch (error) {
    if (isNotFoundError(error)) {
      return { name, ok: false, reason: 'not_found' };
    }
    console.error('community lookup failed', error);
    return 'unavailable';
  }
};

/** The slice of Redis that learning from a pitch needs. */
export type LearnStore = {
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hDel(key: string, fields: string[]): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  zIncrBy(key: string, member: string, value: number): Promise<number>;
  zRemRangeByRank(key: string, start: number, stop: number): Promise<number>;
};

export type LearnKeys = {
  /** The sorted set of learned names. */
  learned: string;
  /** A hash of the pitch comments already counted, so a retry never counts one twice. */
  counted: string;
};

/**
 * Counts the communities of one pitch comment, once. The comment's id is
 * claimed first (`hSetNX` answers 1 only to the first caller), so a second
 * call for the same comment, such as a retried daily build, changes nothing.
 * If counting fails the claim is given back, so a retry can count it; a crash
 * between the claim and the count loses one count, which is the safe way to
 * be wrong. Returns whether this call counted it.
 */
export const learnOnce = async (
  store: LearnStore,
  keys: LearnKeys,
  commentId: string,
  names: readonly string[],
  kept: number,
  claimTtlSeconds: number
): Promise<boolean> => {
  if ((await store.hSetNX(keys.counted, commentId, String(Date.now()))) !== 1) {
    return false;
  }
  try {
    await store.expire(keys.counted, claimTtlSeconds);
    for (const name of dedupeNames(names, names.length)) {
      await store.zIncrBy(keys.learned, name, 1);
    }
    await store.zRemRangeByRank(keys.learned, 0, -(kept + 1));
  } catch (error) {
    await store.hDel(keys.counted, [commentId]).catch(() => undefined);
    throw error;
  }
  return true;
};

/**
 * The pitch comments an edition's battles were built from, with the two
 * communities of each. Only a battle made from a pitch carries its comment id,
 * so a curated rivalry, a trending face-off or an old post teaches nothing.
 */
export const pitchesToLearn = (
  battles: readonly { a: string; b: string; kind?: string | undefined; pitchCommentId?: string | undefined }[]
): { commentId: string; names: [string, string] }[] =>
  battles.flatMap((battle) =>
    battle.kind === 'pitch' && battle.pitchCommentId
      ? [{ commentId: battle.pitchCommentId, names: [battle.a, battle.b] as [string, string] }]
      : []
  );
