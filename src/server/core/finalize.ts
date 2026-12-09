import { redis } from '@devvit/web/server';
import {
  BATTLES_PER_DAY,
  scoreBattle,
  crowdPercentExcludingPick,
  winnerOfBattle,
  isPerfectDay,
} from '../../shared/game';
import type { Pick } from '../../shared/game';
import {
  readAgg,
  readBattles,
  finalizeCursorKey,
  finalizedKey,
  finalizedUsersKey,
  closedKey,
  postDeletedKey,
  USER_DATA_TTL_SECONDS,
  resultsKey,
} from './hive';
import { recordBestsForDay } from './bests';
import {
  FINALIZE_BATCH_SIZE,
  FINALIZE_BUDGET_MS,
  FINALIZE_SAVE_EVERY_PAGES,
  parseScanCursor,
  runInPages,
  skipFinalized,
} from '../finalize-utils';

type StoredPlay = { picks: Pick[]; streak: number };

const parseStoredPlay = (raw: string): StoredPlay | null => {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (
      !Array.isArray(record['picks']) ||
      record['picks'].length !== BATTLES_PER_DAY ||
      typeof record['streak'] !== 'number' ||
      !Number.isSafeInteger(record['streak']) ||
      record['streak'] < 1
    )
      return null;
    const picks = record['picks'].filter((pick): pick is Pick => {
      if (typeof pick !== 'object' || pick === null) return false;
      const item = pick as Record<string, unknown>;
      return (
        (item['side'] === 'A' || item['side'] === 'B') &&
        typeof item['guessA'] === 'number' &&
        Number.isSafeInteger(item['guessA']) &&
        item['guessA'] >= 0 &&
        item['guessA'] <= 100
      );
    });
    return picks.length === BATTLES_PER_DAY
      ? { picks, streak: record['streak'] }
      : null;
  } catch {
    return null;
  }
};

/**
 * Atomically write a post-scoped marker only while its edition is active, with
 * an expiry when `ttlSeconds` is given.
 */
const setWhilePostActive = async (
  postId: string,
  key: string,
  value: string,
  ttlSeconds?: number
): Promise<boolean> => {
  const deletedKey = postDeletedKey(postId);
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await redis.watch(key, deletedKey);
    try {
      if (await redis.get(deletedKey)) {
        await tx.unwatch();
        return false;
      }
      await tx.multi();
      await tx.set(key, value);
      if (ttlSeconds !== undefined) await tx.expire(key, ttlSeconds);
      if ((await tx.exec()) !== null) return true;
    } catch (error) {
      try {
        await tx.unwatch();
      } catch {
        /* transaction already closed */
      }
      throw error;
    }
  }
  throw new Error(`Could not update ${key} for ${postId}`);
};

/**
 * - `finalized`: every player is scored and the edition is marked finalized.
 * - `deleted`: the edition was deleted, so there is nothing to finalize.
 * - `partial`: the time ran out. Nothing is marked finalized; the next call
 *   resumes from the saved place in the scan, so call it again later.
 */
export type FinalizeStatus = 'finalized' | 'deleted' | 'partial';

/**
 * Finalize every stored player result for a closed edition, within a time
 * budget. The plays hash is read a page at a time with `hScan`, never whole, so
 * the memory and the time of one call do not grow with the number of players.
 * The per-user bests write carries its own edition marker, so a player visited
 * twice (a scan may do that) is still scored once and a retry after a partial
 * run is safe. One `hMGet` of that marker per page skips players already done,
 * so a resume or a repeated name costs no transaction. A saved cursor (the scan's place after the last finished page)
 * means a retry does not start from the first player again. It is saved every
 * few pages and always when the time runs out, so a timeout loses no work.
 *
 * If a player's commit throws, the rest of that batch is awaited to the end and
 * then the call rejects, so nothing is left writing after it has returned and a
 * rerun never overlaps it. The saved place is not moved; the page is repeated.
 *
 * `deadline` (a timestamp) lets a caller share one budget across several
 * editions; by default each call gets FINALIZE_BUDGET_MS. At least one batch
 * always runs, so each call moves forward.
 */
export const finalizePost = async (
  postId: string,
  day: number,
  options: {
    deadline?: number;
    now?: () => number;
    /** Players per page and per batch. For tests that need small pages. */
    batchSize?: number;
    /** Pages between saves of the scan's place. For tests. */
    saveEveryPages?: number;
  } = {}
): Promise<FinalizeStatus> => {
  const now = options.now ?? Date.now;
  const deadline = options.deadline ?? now() + FINALIZE_BUDGET_MS;
  const marker = finalizedKey(postId);
  // Closing the gate before reading the aggregate prevents a play that passed
  // an earlier HTTP check from landing after final scores are calculated.
  if (!(await setWhilePostActive(postId, closedKey(postId), String(day))))
    return 'deleted';
  if (await redis.get(marker)) return 'finalized';
  if (await redis.get(postDeletedKey(postId))) return 'deleted';

  const batchSize = options.batchSize ?? FINALIZE_BATCH_SIZE;
  const cursorKey = finalizeCursorKey(postId);
  const resultsHash = resultsKey(postId);
  const finalizedPlayers = finalizedUsersKey(postId);
  const [battles, aggregate, savedCursor] = await Promise.all([
    readBattles(postId),
    readAgg(postId),
    redis.get(cursorKey),
  ]);
  if (await redis.get(postDeletedKey(postId))) return 'deleted';
  if (battles.length !== BATTLES_PER_DAY) {
    return (await setWhilePostActive(postId, marker, String(day)))
      ? 'finalized'
      : 'deleted';
  }

  const outcome = await runInPages({
    cursor: parseScanCursor(savedCursor),
    readPage: async (cursor) => {
      const page = await redis.hScan(resultsHash, cursor, undefined, batchSize);
      const entries = page.fieldValues.map(
        ({ field, value }) => [field, value] as const
      );
      if (entries.length === 0) return { cursor: page.cursor, entries };
      // One read for the whole page tells which players are already finalized (a
      // resumed run, a repeated name), so they cost no transaction. It only saves
      // work: each commit re-reads the marker itself, so if this read fails the
      // page simply goes ahead in full.
      try {
        const done = await redis.hMGet(
          finalizedPlayers,
          entries.map(([name]) => name)
        );
        return { cursor: page.cursor, entries: skipFinalized(entries, done) };
      } catch (error) {
        console.error(
          'finalizePost: could not check who is already finalized',
          error
        );
        return { cursor: page.cursor, entries };
      }
    },
    batchSize,
    saveEvery: options.saveEveryPages ?? FINALIZE_SAVE_EVERY_PAGES,
    deadline,
    now,
    abort: async () => Boolean(await redis.get(postDeletedKey(postId))),
    // The cursor only saves work: bests are written once per player either way,
    // so a failed save is logged and the run goes on.
    saved: async (next) => {
      try {
        await setWhilePostActive(
          postId,
          cursorKey,
          String(next),
          USER_DATA_TTL_SECONDS
        );
      } catch (error) {
        console.error('finalizePost: could not save progress', error);
      }
    },
    handle: async ([username, raw]) => {
      const stored = parseStoredPlay(raw);
      if (!stored) {
        console.error(
          `finalizePost: invalid stored play for ${username} in ${postId}`
        );
        return;
      }
      let total = 0;
      const outcomes: { correct: boolean }[] = [];
      for (let index = 0; index < battles.length; index++) {
        const battle = battles[index];
        const pick = stored.picks[index];
        const counts = aggregate.battles[index];
        if (!battle || !pick || !counts) {
          outcomes.push({ correct: false });
          continue;
        }
        const winner = winnerOfBattle(battle);
        const correct = winner === 'draw' || pick.side === winner;
        outcomes.push({ correct });
        const players = counts.backersA + counts.backersB;
        const peerCrowd = crowdPercentExcludingPick(
          counts.backersA,
          players,
          pick.side,
          battle.seed
        );
        total += scoreBattle(
          day,
          index,
          pick.side,
          winner,
          pick.guessA,
          peerCrowd
        ).points;
      }
      const perfect = isPerfectDay({ battles: outcomes });
      await recordBestsForDay(postId, username, total, stored.streak, perfect);
    },
  });
  if (outcome === 'aborted') return 'deleted';
  if (outcome === 'out-of-time') {
    console.log(
      `finalizePost: out of time for ${postId}; will resume from the saved place`
    );
    return 'partial';
  }

  if (!(await setWhilePostActive(postId, marker, String(day))))
    return 'deleted';
  await redis.del(cursorKey);
  return 'finalized';
};
