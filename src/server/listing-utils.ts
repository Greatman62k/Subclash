// Pure helper for reading a Reddit listing one page at a time. No Devvit imports, so it is unit
// tested directly.
//
// `Listing.all()` always reads to the end of the listing (up to its limit), even when the answer is
// in the first page. A listing sorted by what the caller cares about can stop early instead.

/**
 * The part of Devvit's `Listing` this needs. `get(count)` returns the first `count` items (fewer when
 * the listing runs out), fetching only the pages it has to and keeping what it already fetched, so
 * asking for more later never re-reads an earlier page.
 */
export type PagedListing<T> = {
  get(count: number): Promise<T[]>;
};

export type ReadPagesOptions<T> = {
  /** Items per request. Use the listing's own page size, so each step is one request. */
  pageSize: number;
  /** The most items to read in all. Use the listing's own limit. */
  limit: number;
  /**
   * Called with each new page, in order, and with everything read so far. Returning true stops: no
   * further page is requested. May be async. If it throws, the read fails with it.
   */
  done: (page: readonly T[], soFar: readonly T[]) => boolean | Promise<boolean>;
};

/**
 * Reads a listing page by page until `done` says to stop, the listing runs out, or `limit` items
 * have been read. Always returns every item read, in listing order, including the page `done`
 * stopped on. A page is one request, so a caller that stops after the first page costs one request
 * where `.all()` would cost up to `limit / pageSize`.
 */
export const readListingPages = async <T>(
  listing: PagedListing<T>,
  { pageSize, limit, done }: ReadPagesOptions<T>
): Promise<T[]> => {
  const step = Math.max(1, Math.floor(pageSize));
  const cap = Math.max(0, Math.floor(limit));
  let items: T[] = [];
  let want = 0;
  while (items.length < cap) {
    want = Math.min(want + step, cap);
    const read = await listing.get(want);
    const page = read.slice(items.length);
    items = read;
    // Nothing new: the listing has run out.
    if (page.length === 0) break;
    if (await done(page, items)) break;
  }
  return items;
};
