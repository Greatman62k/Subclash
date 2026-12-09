import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fakeListing } from './fake-listing';
import { readListingPages } from './listing-utils';

const numbers = (count: number) => Array.from({ length: count }, (_, i) => i);

describe('readListingPages', () => {
  it('reads to the end, a request per page, when nothing says to stop', async () => {
    const listing = fakeListing(numbers(250), 100);
    const items = await readListingPages(listing, { pageSize: 100, limit: 1000, done: () => false });
    assert.deepEqual(items, numbers(250));
    assert.equal(listing.state.requests, 3);
  });

  it('stops after the page `done` accepts and asks for no more', async () => {
    const listing = fakeListing(numbers(1000), 100);
    const pages: number[] = [];
    const items = await readListingPages(listing, {
      pageSize: 100,
      limit: 1000,
      done: (page) => {
        pages.push(page.length);
        return page.includes(150);
      },
    });
    assert.equal(items.length, 200, 'the stopping page is kept whole');
    assert.deepEqual(pages, [100, 100]);
    assert.equal(listing.state.requests, 2, 'two requests where .all() costs ten');
  });

  it('hands `done` only the new page, plus everything so far', async () => {
    const listing = fakeListing(numbers(250), 100);
    const seen: Array<[number, number, number]> = [];
    await readListingPages(listing, {
      pageSize: 100,
      limit: 1000,
      done: (page, soFar) => {
        seen.push([page[0] ?? -1, page.length, soFar.length]);
        return false;
      },
    });
    assert.deepEqual(seen, [[0, 100, 100], [100, 100, 200], [200, 50, 250]]);
  });

  it('can stop on the very first page, for one request', async () => {
    const listing = fakeListing(numbers(1000), 100);
    const items = await readListingPages(listing, { pageSize: 100, limit: 1000, done: () => true });
    assert.equal(items.length, 100);
    assert.equal(listing.state.requests, 1);
  });

  it('never reads past the limit', async () => {
    const listing = fakeListing(numbers(1000), 100, 250);
    const items = await readListingPages(listing, { pageSize: 100, limit: 250, done: () => false });
    assert.equal(items.length, 250);
    assert.deepEqual(listing.state.asked, [100, 200, 250]);
  });

  it('returns an empty list for an empty listing, after one request', async () => {
    const listing = fakeListing<number>([], 100);
    const items = await readListingPages(listing, { pageSize: 100, limit: 1000, done: () => false });
    assert.deepEqual(items, []);
    assert.equal(listing.state.requests, 1);
  });

  it('does not call `done` for a page that is empty', async () => {
    const listing = fakeListing(numbers(100), 100);
    let calls = 0;
    await readListingPages(listing, {
      pageSize: 100,
      limit: 1000,
      done: () => {
        calls += 1;
        return false;
      },
    });
    assert.equal(calls, 1);
    assert.equal(listing.state.requests, 1, 'the exhausted listing is not asked again over the network');
  });

  it('awaits an async `done`', async () => {
    const listing = fakeListing(numbers(1000), 100);
    const items = await readListingPages(listing, {
      pageSize: 100,
      limit: 1000,
      done: async (page) => {
        await new Promise((resolve) => setImmediate(resolve));
        return page.length > 0;
      },
    });
    assert.equal(items.length, 100);
  });

  it('fails with whatever `done` or the listing throws', async () => {
    await assert.rejects(
      readListingPages(fakeListing(numbers(300), 100), {
        pageSize: 100,
        limit: 1000,
        done: () => {
          throw new Error('judge broke');
        },
      }),
      /judge broke/
    );
    await assert.rejects(
      readListingPages(
        {
          get: async () => {
            throw new Error('reddit down');
          },
        },
        { pageSize: 100, limit: 1000, done: () => false }
      ),
      /reddit down/
    );
  });

  it('copes with a short page by reading on until the count is met', async () => {
    // Reddit may return fewer items than asked for; the listing then fetches again to fill the count.
    const listing = fakeListing(numbers(400), 60);
    const items = await readListingPages(listing, { pageSize: 100, limit: 1000, done: () => false });
    assert.deepEqual(items, numbers(400));
  });

  it('treats a page size below one as one, and a limit of zero as nothing to read', async () => {
    const listing = fakeListing(numbers(5), 1);
    const items = await readListingPages(listing, { pageSize: 0, limit: 3, done: () => false });
    assert.deepEqual(items, [0, 1, 2]);
    const none = fakeListing(numbers(5), 1);
    assert.deepEqual(await readListingPages(none, { pageSize: 100, limit: 0, done: () => false }), []);
    assert.equal(none.state.requests, 0);
  });
});
