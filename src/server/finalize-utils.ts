// Pure helpers for finalizing an edition in bounded, resumable steps. No Devvit
// imports, so they are unit tested directly.

/**
 * Players handled at once, and the page size asked of `hScan`. Redis treats the
 * page size as a hint (a small hash comes back whole), so a page is split into
 * batches of this size and never run all at once.
 *
 * It sets how hard finalize hits Redis. Each player is a short chain of calls,
 * and one step of it (the three reads in `recordBestsForDay`) goes out together,
 * so up to 3 x this many calls can be in flight at once. What Devvit limits is
 * commands a second per installation (40,000, shared with live traffic), and
 * finalize's rate is its calls divided by the time they take, so it rises as
 * Redis answers faster. The round-trip budget test prints the rate at 5 ms a
 * call and the latency at which it would reach the limit. Lower this to slow
 * finalize down; the rate is in proportion to it.
 *
 * It starts at 50, half of what the throughput numbers would allow, until real
 * Redis latency has been seen: the rate is in proportion to it, so doubling it
 * is a one-line change once the numbers are known, and cheap to undo.
 */
export const FINALIZE_BATCH_SIZE = 50;

/**
 * How many finished pages between saves of the scan's place. Every save is a
 * small transaction of its own, so saving after each page of 100 would spend a
 * large share of the run on bookkeeping. The cost of saving less often is
 * bounded: if a run dies between saves, the next one repeats at most this many
 * pages, and a repeated player is a no-op (see `recordBestsForDay`). A run that
 * stops on the clock always saves its last place first, so a timeout loses
 * nothing.
 */
export const FINALIZE_SAVE_EVERY_PAGES = 3;

/**
 * How long one scheduler run may spend finalizing, across every edition it
 * visits. Finalizing a big edition takes several runs rather than one request
 * that runs out of time, and it never starts over: see `parseScanCursor`.
 */
export const FINALIZE_BUDGET_MS = 12_000;

type Entry = readonly [name: string, value: string];

/** One page of an `hScan`: where to read next (0 means the scan is complete) and what it returned. */
export type ScanPage = { cursor: number; entries: readonly Entry[] };

/**
 * Reads a saved `hScan` cursor. Only a plain non-negative whole number counts;
 * anything else (nothing saved, or the username an earlier version of the app
 * saved here) means "start from the beginning", which is always safe because
 * each player is scored once, whatever the number of times they are visited.
 */
export const parseScanCursor = (raw: string | null | undefined): number => {
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) return 0;
  const cursor = Number(raw);
  return Number.isSafeInteger(cursor) ? cursor : 0;
};

/**
 * Drops the entries a page-level `hMGet` of the finalized-players marker says
 * are done (`'1'`), keeping the order of the rest. `flags` answers `entries`
 * one for one, as `hMGet` does, with null for a player not marked.
 *
 * This only saves work, never decides it: the commit of one player re-reads
 * their marker inside its own transaction, so a player kept here who was
 * finalized in the meantime is still a no-op, and a player dropped here really
 * is finalized, because the marker is only ever written with their bests.
 */
export const skipFinalized = <T extends Entry>(
  entries: readonly T[],
  flags: readonly (string | null | undefined)[]
): T[] => entries.filter((_, index) => flags[index] !== '1');

export type BatchOutcome = 'finished' | 'out-of-time' | 'aborted';

/**
 * Walks a hash page by page (`readPage`, usually `hScan`), handling each page's
 * entries `batchSize` at a time (each batch in parallel), and reports where it
 * stopped.
 *
 * - A scan visits every entry that stays in the hash for the whole walk at
 *   least once, in no particular order, and may visit one twice. So `handle`
 *   must be safe to repeat; the saved place is a position in the scan, not a
 *   name.
 * - A batch is settled before anything is thrown. If `handle` rejects for one
 *   player, the rest of that batch is awaited to the end first, and then the
 *   first failure in the batch's order is rethrown. A rejected run therefore
 *   leaves nothing writing behind it, and a rerun never overlaps it. No later
 *   batch or page is started, and the place is not saved: the failed page is
 *   repeated, which `handle` tolerates.
 * - Always reads at least one page, so every call makes progress even when the
 *   time was already spent by the work before it.
 * - Before every later page it stops if the time is up ('out-of-time') or if
 *   `abort` says to ('aborted'). A page that has started is always finished,
 *   so the place saved never skips anyone. `abort` is asked while the page is
 *   being read, not before it, so the check costs no round trip of its own; if
 *   it says to stop, the page that was read is dropped unhandled.
 * - After every `saveEvery` pages that are not the last it calls `saved` with
 *   the cursor to continue from, so a later run can pick up there. A run that
 *   returns 'out-of-time' first saves the place it reached if it has not been
 *   saved yet, so stopping on the clock never repeats finished pages. 'aborted'
 *   saves nothing (the edition is gone) and a run that throws saves nothing
 *   more: the next run repeats at most `saveEvery - 1` pages, which `handle`
 *   already has to tolerate.
 */
export const runInPages = async (options: {
  /** Where to start: 0 for the beginning, or a cursor saved by an earlier run. */
  cursor: number;
  readPage: (cursor: number) => Promise<ScanPage>;
  batchSize: number;
  deadline: number;
  now: () => number;
  handle: (entry: Entry) => Promise<void>;
  saved: (cursor: number) => Promise<void>;
  abort: () => Promise<boolean>;
  /** Pages between saves of the place. Defaults to 1: save after every page. */
  saveEvery?: number;
}): Promise<BatchOutcome> => {
  const batchSize = Math.max(1, Math.floor(options.batchSize));
  const saveEvery = Math.max(1, Math.floor(options.saveEvery ?? 1));
  let cursor = options.cursor;
  let unsaved = 0;
  for (let pages = 0; ; pages++) {
    if (pages > 0 && options.now() >= options.deadline) {
      if (await options.abort()) return 'aborted';
      if (unsaved > 0) await options.saved(cursor);
      return 'out-of-time';
    }
    const [gone, page] = await Promise.all([
      options.abort(),
      options.readPage(cursor),
    ]);
    if (gone) return 'aborted';
    for (let offset = 0; offset < page.entries.length; offset += batchSize) {
      const results = await Promise.allSettled(
        page.entries
          .slice(offset, offset + batchSize)
          .map(async (entry) => options.handle(entry))
      );
      const failed = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected'
      );
      if (failed) throw failed.reason;
    }
    if (page.cursor === 0) return 'finished';
    cursor = page.cursor;
    unsaved++;
    if (unsaved >= saveEvery) {
      await options.saved(cursor);
      unsaved = 0;
    }
  }
};
