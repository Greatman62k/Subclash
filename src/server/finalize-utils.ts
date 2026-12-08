// Pure helpers for finalizing an edition in bounded, resumable steps. No Devvit
// imports, so they are unit tested directly.

/**
 * Players handled at once, and the page size asked of `hScan`. Redis treats the
 * page size as a hint (a small hash comes back whole), so a page is split into
 * batches of this size and never run all at once.
 */
export const FINALIZE_BATCH_SIZE = 20;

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
 * - Always reads at least one page, so every call makes progress even when the
 *   time was already spent by the work before it.
 * - Before every later page it stops if the time is up ('out-of-time') or if
 *   `abort` says to ('aborted'). A page that has started is always finished,
 *   so the place saved never skips anyone.
 * - After every page that is not the last it calls `saved` with the cursor to
 *   continue from, so a later run can pick up there.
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
}): Promise<BatchOutcome> => {
  const batchSize = Math.max(1, Math.floor(options.batchSize));
  let cursor = options.cursor;
  for (let pages = 0; ; pages++) {
    if (await options.abort()) return 'aborted';
    if (pages > 0 && options.now() >= options.deadline) return 'out-of-time';
    const page = await options.readPage(cursor);
    for (let offset = 0; offset < page.entries.length; offset += batchSize) {
      await Promise.all(page.entries.slice(offset, offset + batchSize).map((entry) => options.handle(entry)));
    }
    if (page.cursor === 0) return 'finished';
    cursor = page.cursor;
    await options.saved(cursor);
  }
};
