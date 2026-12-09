import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { reddit } from '@devvit/web/server';
import { POST_HOUR_UTC } from '../shared/game';
import {
  EXISTING_POST_SCAN_LIMIT,
  EXISTING_POST_SCAN_PAGE_SIZE,
  editionNotBeforeMs,
  findExistingDailyPost,
  findRecordedDailyPost,
} from './core/post/existing-post';
import { SUBREDDIT, TODAY, asViewer } from './edition-fixtures';
import { fakeListing } from './fake-listing';

/**
 * After a crash the daily build looks for a post it already submitted, so it does not submit a second.
 * The newest posts are read a page at a time, and the read stops when the post is found or a page
 * reaches posts from before the edition could exist.
 */
type FakePost = { id: string; authorName: string; title: string; createdAt: Date };

const APP = 'subclash-app';
const EDITION = TODAY + 1;
const POSTED_AT = Date.UTC(2026, 11, 8, POST_HOUR_UTC, 0, 5);
const MINUTE = 60_000;
/** Minutes (after the post time) of a moment 30 minutes before the edition's date began. */
const BEFORE_EDITION = -POST_HOUR_UTC * 60 - 30;

/** A post made `minutesAfter` the daily post time (negative: before it). */
const post = (id: string, title: string, minutesAfter: number, authorName = APP): FakePost => ({
  id, authorName, title, createdAt: new Date(POSTED_AT + minutesAfter * MINUTE),
});
const ours = (minutesAfter = 0, edition = EDITION) => post('t3_ours', `SubClash #${edition}: cats vs dogs`, minutesAfter);
/** `count` posts by other people made after `startMinutes`, newest first. */
const chatter = (count: number, startMinutes: number, prefix = 'c'): FakePost[] =>
  Array.from({ length: count }, (_, i) => post(`t3_${prefix}${i}`, `Question ${i}`, startMinutes - i, `user${i}`));

describe('findExistingDailyPost', () => {
  const real = { getNewPosts: Reflect.get(reddit, 'getNewPosts'), getAppUser: Reflect.get(reddit, 'getAppUser') };
  let stub: { listing: ReturnType<typeof fakeListing<FakePost>>; options: unknown[] };
  let appUser: { username: string } | undefined = { username: APP };

  /** Installs the subreddit's listing, newest first. */
  const serve = (posts: FakePost[]) => {
    stub = { listing: fakeListing(posts, EXISTING_POST_SCAN_PAGE_SIZE, EXISTING_POST_SCAN_LIMIT), options: [] };
    Reflect.set(reddit, 'getNewPosts', (options: unknown) => {
      stub.options.push(options);
      return stub.listing;
    });
  };
  const find = (day = TODAY) => asViewer(undefined, undefined, () => findExistingDailyPost(day));

  before(() => {
    Reflect.set(reddit, 'getAppUser', async () => appUser);
  });
  after(() => {
    for (const [name, original] of Object.entries(real)) Reflect.set(reddit, name, original);
  });

  it('asks for the subreddit\'s newest 1000 posts in pages of 100, as before', async () => {
    serve([ours()]);
    await find();
    assert.deepEqual(stub.options, [{ subredditName: SUBREDDIT, limit: 1000, pageSize: 100 }]);
  });

  it('finds the app\'s post for the edition on the first page, in one request', async () => {
    serve([...chatter(40, 120), ours(1), ...chatter(900, BEFORE_EDITION, 'old')]);
    const found = await find();
    assert.equal(found?.id, 't3_ours');
    assert.equal(stub.listing.state.requests, 1, 'ten pages read before');
  });

  it('does not take someone else\'s post with the same title, and reads on to the real one', async () => {
    const impostor = { ...ours(60), id: 't3_impostor', authorName: 'someone_else' };
    serve([...chatter(50, 200), impostor, ...chatter(50, 100, 'mid'), ours(1), ...chatter(100, BEFORE_EDITION, 'old')]);
    const found = await find();
    assert.equal(found?.id, 't3_ours');
    assert.equal(stub.listing.state.requests, 2);
  });

  it('takes the newest of two, as the full read did', async () => {
    const older = { ...ours(1), id: 't3_first' };
    const newer = { ...ours(30), id: 't3_second' };
    serve([newer, older]);
    assert.equal((await find())?.id, 't3_second');
  });

  it('knows the app\'s earlier name', async () => {
    serve([post('t3_legacy', `ReddiClash #${EDITION}: cats vs dogs`, 1)]);
    assert.equal((await find())?.id, 't3_legacy');
  });

  it('matches the edition number exactly', async () => {
    serve([
      post('t3_other_day', `SubClash #${EDITION - 1}: cats vs dogs`, 5),
      post('t3_longer', `SubClash #${EDITION}0: cats vs dogs`, 4),
      post('t3_test', `[TEST] SubClash #${EDITION}: cats vs dogs`, 3),
    ]);
    assert.equal(await find(), null);
  });

  it('stops at the page that reaches posts from before the edition, when the post is not there', async () => {
    // 150 posts since the post time, then yesterday's: the first old post is on page 2.
    serve([...chatter(150, 400), ...chatter(850, BEFORE_EDITION, 'old')]);
    assert.equal(await find(), null);
    assert.equal(stub.listing.state.requests, 2, 'ten pages read before');
  });

  it('reads a single page of a quiet subreddit whose newest posts are all older than the edition', async () => {
    serve([...chatter(100, BEFORE_EDITION, 'old'), ...chatter(900, BEFORE_EDITION - 600, 'older')]);
    assert.equal(await find(), null);
    assert.equal(stub.listing.state.requests, 1);
  });

  it('reads on while every page is newer than the edition, up to the limit', async () => {
    serve(chatter(1000, 5000));
    assert.equal(await find(), null);
    assert.equal(stub.listing.state.requests, 10);
  });

  it('still returns the post when it shares a page with older ones', async () => {
    serve([...chatter(10, 100), ours(1), ...chatter(80, BEFORE_EDITION, 'old')]);
    assert.equal((await find())?.id, 't3_ours');
  });

  it('takes the post from before POST_HOUR_UTC on the edition\'s date, a safe bound for a clock that is off', async () => {
    serve([post('t3_early', `SubClash #${EDITION}: cats vs dogs`, -60 * (POST_HOUR_UTC - 1)), ...chatter(5, -60 * 20, 'old')]);
    assert.equal((await find())?.id, 't3_early');
  });

  it('is not stopped early for an edition whose date is not today', async () => {
    const dayBefore = post('t3_prev', `SubClash #${EDITION - 1}: cats vs dogs`, -24 * 60 + 1);
    serve([...chatter(30, 30), dayBefore, ...chatter(30, -24 * 60 - 30, 'old')]);
    assert.equal((await find(TODAY - 1))?.id, 't3_prev');
    assert.equal(stub.listing.state.requests, 1);
  });

  it('finds nothing without an app account, and does not throw', async () => {
    appUser = undefined;
    try {
      serve([ours()]);
      assert.equal(await find(), null);
    } finally {
      appUser = { username: APP };
    }
  });

  it('fails when Reddit fails, so the build keeps its snapshot and retries', async () => {
    Reflect.set(reddit, 'getNewPosts', () => ({ get: async () => { throw new Error('reddit down'); } }));
    await assert.rejects(find(), /reddit down/);
  });

  it('fails when the app account cannot be read', async () => {
    serve([ours()]);
    Reflect.set(reddit, 'getAppUser', async () => { throw new Error('no app user'); });
    try {
      await assert.rejects(find(), /no app user/);
    } finally {
      Reflect.set(reddit, 'getAppUser', async () => appUser);
    }
  });

  it('puts the earliest moment of an edition at midnight UTC on its date, hours before its post time', () => {
    assert.equal(editionNotBeforeMs(TODAY), Date.UTC(2026, 11, 8));
    assert.ok(editionNotBeforeMs(TODAY) < Date.UTC(2026, 11, 8, POST_HOUR_UTC));
  });

  describe('findRecordedDailyPost', () => {
    const realGetPostById = Reflect.get(reddit, 'getPostById');
    after(() => Reflect.set(reddit, 'getPostById', realGetPostById));

    it('reads the post by its id, in one request, with no search', async () => {
      const asked: string[] = [];
      Reflect.set(reddit, 'getPostById', async (id: string) => { asked.push(id); return { id }; });
      assert.deepEqual(await findRecordedDailyPost('t3_made'), { id: 't3_made' });
      assert.deepEqual(asked, ['t3_made']);
    });

    it('returns null when the post cannot be read, so the caller searches instead', async () => {
      Reflect.set(reddit, 'getPostById', async () => { throw new Error('not found'); });
      const warn = console.warn;
      console.warn = () => undefined;
      try {
        assert.equal(await findRecordedDailyPost('t3_gone'), null);
      } finally {
        console.warn = warn;
      }
    });
  });
});
