/**
 * A stand-in for Devvit's `Listing`, for tests. `get` copies the real one: it fetches one `pageSize`
 * request at a time while it has more and holds fewer than the count asked for (capped at the
 * listing's own limit), keeps what it fetched, and returns a fresh slice. `state.requests` counts the
 * fetches, which is what costs on Reddit.
 */
export const fakeListing = <T>(all: readonly T[], pageSize: number, limit = Infinity) => {
  const children: T[] = [];
  let cursor = 0;
  let started = false;
  const state = { requests: 0, asked: [] as number[] };
  const hasMore = () => !started || cursor < all.length;
  return {
    state,
    get: async (count: number): Promise<T[]> => {
      state.asked.push(count);
      const cap = Math.min(count, limit);
      while (hasMore() && children.length < cap) {
        state.requests += 1;
        started = true;
        const page = all.slice(cursor, cursor + pageSize);
        cursor += page.length;
        children.push(...page);
      }
      return children.slice(0, cap);
    },
    /** What `.all()` would have done: every page to the end. Kept so a test can show what changed. */
    all: async (): Promise<T[]> => {
      while (hasMore() && children.length < limit) {
        state.requests += 1;
        started = true;
        const page = all.slice(cursor, cursor + pageSize);
        cursor += page.length;
        children.push(...page);
      }
      return children.slice(0, limit);
    },
  };
};
