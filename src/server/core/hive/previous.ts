import { redis } from '@devvit/web/server';
import { BATTLES_PER_DAY } from '../../../shared/game';
import type { BattleDef } from '../../content';
import type { Agg } from './aggregate';
import { isAggregateCurrent, readAggSeen } from './aggregate';
import { readBattles } from './battles';
import { finalizedKey, postDeletedKey, postForDayKey, resultsKey, scoreDistKey } from './keys';
import { together } from '../together';

type PreviousFrame = {
  postId: string;
  battles: BattleDef[];
  aggregateCurrent: boolean;
};

type PreviousEdition = {
  postId: string;
  battles: BattleDef[];
  agg: Agg;
};

export type Previous = PreviousEdition & {
  /** The viewer's stored play; never shared between callers. */
  play: string | undefined;
  /** Final score counts, shared only after the finalized marker was seen. */
  scores: Record<string, string> | null;
};

type PreviousMemoEntry = {
  /** The day index and immutable snapshot facts are shared across concurrent requests. */
  postId: Promise<string | undefined>;
  frame: Promise<PreviousFrame | null>;
  /** The aggregate is started once after the version marker has been read. */
  aggregate?: Promise<Agg>;
  /** Only populated after a finalized marker was observed and the read succeeded. */
  scores?: Record<string, string>;
  scoresPromise?: Promise<Record<string, string>>;
  /** Infinity while loading; otherwise the fixed expiry time, set after a successful aggregate load. */
  expiresAt: number;
};

const PREVIOUS_MEMO_TTL_MS = 60_000;
const MAX_PREVIOUS_MEMO_ENTRIES = 4;
const previousMemo = new Map<number, PreviousMemoEntry>();
let memoNow: () => number = Date.now;

/** Test seam for deterministic expiry tests. Production always uses Date.now. */
export const setPreviousMemoClockForTests = (clock: () => number): void => {
  memoNow = clock;
  previousMemo.clear();
};

/** Clear the isolate-local memo and restore its production clock. */
export const resetPreviousMemoForTests = (): void => {
  previousMemo.clear();
  memoNow = Date.now;
};

const prunePreviousMemo = (): void => {
  const now = memoNow();
  for (const [day, entry] of previousMemo) {
    if (entry.expiresAt !== Number.POSITIVE_INFINITY && entry.expiresAt <= now) {
      previousMemo.delete(day);
    }
  }
  while (previousMemo.size > MAX_PREVIOUS_MEMO_ENTRIES) {
    const oldest = previousMemo.keys().next().value;
    if (oldest === undefined) break;
    previousMemo.delete(oldest);
  }
};

/**
 * The immutable snapshot facts for yesterday. The calendar-day check inside
 * commitPlay's WATCH transaction closes the edition at the day boundary even
 * before the scheduler writes its explicit closed marker. The aggregate is
 * loaded separately, after its version marker has been observed.
 */
const readPreviousFrame = async (postId: string): Promise<PreviousFrame | null> => {
  const [deleted, battles, aggregateCurrent] = await together([
    () => redis.get(postDeletedKey(postId)),
    () => readBattles(postId),
    () => isAggregateCurrent(postId),
  ]);
  if (deleted || battles.length !== BATTLES_PER_DAY) return null;
  return { postId, battles, aggregateCurrent };
};

const getPreviousMemoEntry = (day: number): PreviousMemoEntry => {
  prunePreviousMemo();
  const existing = previousMemo.get(day);
  if (existing && (existing.expiresAt === Number.POSITIVE_INFINITY || existing.expiresAt > memoNow())) {
    return existing;
  }
  if (existing) previousMemo.delete(day);

  // Resolve the day index once. A cold caller waits for this lookup, then
  // starts the frame reads beside its viewer reads. A warm call pays neither.
  const postId = redis.hGet(postForDayKey(day - 1), 'id');
  const entry: PreviousMemoEntry = {
    postId,
    frame: postId.then((previousPostId) => previousPostId ? readPreviousFrame(previousPostId) : null).catch((error: unknown) => {
      if (previousMemo.get(day) === entry) previousMemo.delete(day);
      throw error;
    }),
    expiresAt: Number.POSITIVE_INFINITY,
  };
  void entry.frame.then((frame) => {
    if (!frame && previousMemo.get(day) === entry) previousMemo.delete(day);
  }, () => { /* the rejection handler above evicts the entry */ });
  previousMemo.set(day, entry);
  prunePreviousMemo();
  return entry;
};

/** One aggregate read per memo entry, shared by every viewer and concurrent request. */
const readPreviousAggregate = (day: number, entry: PreviousMemoEntry, frame: PreviousFrame): Promise<Agg> => {
  if (entry.aggregate) return entry.aggregate;
  const pending = readAggSeen(frame.postId, frame.aggregateCurrent).then((agg) => {
    entry.expiresAt = memoNow() + PREVIOUS_MEMO_TTL_MS;
    prunePreviousMemo();
    return agg;
  }).catch((error: unknown) => {
    // A failed base load is not retained. The next request starts from the index again.
    if (previousMemo.get(day) === entry) previousMemo.delete(day);
    delete entry.aggregate;
    throw error;
  });
  entry.aggregate = pending;
  return pending;
};

/** Share score counts only after the caller has observed the finalized marker. */
const readFinalizedScores = (entry: PreviousMemoEntry, postId: string): Promise<Record<string, string>> => {
  if (entry.scores !== undefined) return Promise.resolve(entry.scores);
  if (entry.scoresPromise) return entry.scoresPromise;

  const pending = redis.hGetAll(scoreDistKey(postId)).then((scores) => {
    entry.scores = scores;
    return scores;
  });
  entry.scoresPromise = pending;
  void pending.then(
    () => { if (entry.scoresPromise === pending) delete entry.scoresPromise; },
    () => { if (entry.scoresPromise === pending) delete entry.scoresPromise; }
  );
  return pending;
};

/** A read about the viewer, not the edition; failure only hides their standing. */
const aboutViewer = async <T>(label: string, read: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await read();
  } catch (error) {
    console.error(`${label} failed`, error);
    return fallback;
  }
};

/**
 * Yesterday's edition, or null when there is none (day 0, no post, a deleted
 * edition, or no usable snapshot). Shared edition data is memoized for 60
 * seconds within this server isolate. Each viewer's play is always read live;
 * finalized score counts are shared only after the finalized marker is seen.
 * Every request checks deletion after its reads, including a memo hit.
 */
export const loadPrevious = async (day: number, viewer?: string): Promise<Previous | null> => {
  if (day < 1) return null;

  const entry = getPreviousMemoEntry(day);
  const postId = await entry.postId;
  if (!postId) return null;

  const [frame, play, finalized] = await together([
    () => entry.frame,
    () => viewer === undefined
      ? Promise.resolve(undefined)
      : aboutViewer('previous play', () => redis.hGet(resultsKey(postId), viewer), undefined),
    () => viewer === undefined || entry.scores !== undefined
      ? Promise.resolve(null)
      : aboutViewer('previous finalized marker', () => redis.get(finalizedKey(postId)), null),
  ]);
  if (!frame) return null;

  const [agg, scoresRead] = await together([
    () => readPreviousAggregate(day, entry, frame),
    () => viewer !== undefined && play && (entry.scores !== undefined || finalized)
      ? aboutViewer('previous score counts', () => readFinalizedScores(entry, postId), null)
      : Promise.resolve(null),
  ]);
  const scores = viewer !== undefined && play ? scoresRead : null;

  // This remains per-request: cached data must never mask a Reddit deletion.
  if (await redis.get(postDeletedKey(postId))) {
    if (previousMemo.get(day) === entry) previousMemo.delete(day);
    return null;
  }

  return { postId, battles: frame.battles, agg, play, scores };
};
