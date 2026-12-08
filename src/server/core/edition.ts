import { redis } from '@devvit/web/server';
import { BATTLES_PER_DAY } from '../../shared/game';
import type { BattleDef } from '../content';
import {
  closedKey,
  getDay,
  isAggregateCurrent,
  isClosedOn,
  isTestPost,
  postDeletedKey,
  readAggSeen,
  readBattles,
} from './hive';
import type { Agg } from './hive';
import { BattlesUnavailableError, ensureBattles } from './seed';
import { together } from './together';

/**
 * The one place a request learns what an edition is.
 *
 * Every read path used to find out one fact at a time: the deleted flag, then
 * the battles, then the day, whether it is a test post, the closed marker and
 * the crowd aggregate, each waiting for the one before although none of them
 * needs it. Here they start together, so a request pays for the slowest read
 * of a round instead of the sum of them.
 *
 * Rounds (a round is one wait; everything inside it runs side by side):
 *
 *   1. deleted flag, battle snapshot, day, test flag, closed marker, aggregate
 *      version, and the caller's early reads (the viewer's own records).
 *   2. the aggregate's counts, and the caller's next reads (everything that
 *      needs the day, the test flag or the battles).
 *
 * The one ordering that must hold is kept: the counts are read only after the
 * version marker was seen current (or the post was migrated), exactly as
 * readAgg does, so a half-migrated post is never mistaken for its totals.
 */

/** What a write route needs before it touches anything: the day, and whether the edition is open. */
export type Gate = {
  day: number | null;
  test: boolean;
  /**
   * True when the edition's date has passed or it was closed early. False when
   * it has no day yet, so a caller checks day first.
   */
  closed: boolean;
};

/**
 * The day, the test flag and the closed marker, read together. The write
 * routes asked for these one after another (three round trips) and used the
 * same rule for "closed" as the read routes; isClosedOn is that rule.
 *
 * The marker is read even for a past edition, which isPostClosed skips: one
 * call spent so that the other two do not wait for the day to be known first.
 *
 * This is a read for a decision made now. A route that waits (on Reddit, say)
 * between this and the write it guards asks isPostClosed again afterwards.
 */
export const readGate = async (postId: string): Promise<Gate> => {
  const [day, test, marker] = await together([
    () => getDay(postId),
    () => isTestPost(postId),
    () => redis.get(closedKey(postId)),
  ]);
  return { day, test, closed: day !== null && isClosedOn(day, marker) };
};

/** What fixes an edition: its battles and the facts about its day. Nothing here changes while a request runs, except closed. */
export type Frame = {
  postId: string;
  battles: BattleDef[];
  day: number;
  test: boolean;
  closed: boolean;
};

export type Edition = Frame & { agg: Agg };

type FrameRound = { frame: Frame; aggregateCurrent: boolean };

const readFacts = (postId: string) =>
  together([
    () => getDay(postId),
    () => isTestPost(postId),
    () => redis.get(closedKey(postId)),
    () => isAggregateCurrent(postId),
  ]);

const readFrameRound = async (postId: string): Promise<FrameRound> => {
  const [deleted, stored, firstFacts] = await together([
    () => redis.get(postDeletedKey(postId)),
    () => readBattles(postId),
    () => readFacts(postId),
  ]);
  // A deleted edition is gone, whatever else was read beside the flag.
  if (deleted) throw new BattlesUnavailableError(postId, true);
  let battles = stored;
  let facts = firstFacts;
  if (battles.length !== BATTLES_PER_DAY) {
    // No snapshot yet (an older version's post, say): build it here. That also
    // records the day, so what was read beside the missing snapshot is stale.
    // ensureBattles throws for a deleted, historical or unbuildable edition.
    battles = await ensureBattles(postId);
    facts = await readFacts(postId);
  }
  if (battles.length !== BATTLES_PER_DAY) throw new BattlesUnavailableError(postId);
  const [day, test, marker, aggregateCurrent] = facts;
  if (day === null) throw new Error(`Missing edition day for ${postId}`);
  return { frame: { postId, battles, day, test, closed: isClosedOn(day, marker) }, aggregateCurrent };
};

/**
 * The battles, the day, the test flag and the closed state of an edition, in
 * one round (two when the battles have to be built). Throws
 * BattlesUnavailableError for a deleted edition or one with no usable
 * snapshot, and a plain error for a snapshot with no recorded day.
 *
 * Closing and finalizing belong to the scheduler, never to a page load, so
 * this only reads.
 */
export const loadFrame = async (postId: string): Promise<Frame> => (await readFrameRound(postId)).frame;

export type EditionReads<E, N> = {
  /** Reads that need nothing from the edition (the viewer's own records, say). Started with round 1. */
  early: () => Promise<E>;
  /** Reads that need the day, the test flag or the battles. Started the moment those are known, with the counts. */
  next: (frame: Frame, early: E) => Promise<N>;
};

/**
 * The edition with its crowd counts, plus whatever the caller reads beside it:
 * early in round 1 and next in round 2. Two rounds for an edition whose
 * snapshot exists, where the same reads took about eight in sequence.
 *
 * Each round starts its reads through `together`: a read that throws before it
 * returns a promise is that read's failure, every read has a handler, and a
 * failure gives the others a short grace to land (see together.ts) rather than
 * waiting on the slowest.
 */
export const loadEdition = async <E, N>(
  postId: string,
  reads: EditionReads<E, N>
): Promise<{ edition: Edition; early: E; next: N }> => {
  const [{ frame, aggregateCurrent }, early] = await together([
    () => readFrameRound(postId),
    reads.early,
  ]);
  const [agg, next] = await together([
    () => readAggSeen(postId, aggregateCurrent),
    () => reads.next(frame, early),
  ]);
  return { edition: { ...frame, agg }, early, next };
};
