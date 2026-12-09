import { describe, it, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { reddit, redis } from '@devvit/web/server';
import { formatPitch } from '../shared/game';
import {
  PITCH_LISTING_LIMIT,
  PITCH_LISTING_PAGE_SIZE,
  PITCH_STRICT_WINDOW_MS,
  findCommunityPitches,
} from './core/post/community-pitch';
import { editionPostTimeMs } from './core/post/edition-time';
import { postForDayKey, promptCommentKey, userCommentRefKey } from './core/hive/keys';
import { asViewer, quietly } from './edition-fixtures';
import { fakeListing } from './fake-listing';
import { createFakeRedis } from './fake-redis';

/**
 * Yesterday's thread is read once a day to find the community pitches. The listing is sorted by
 * score and a pitch needs a score of 2, so the read stops at the first page with no comment that
 * reaches it. These pin how many requests that costs, and that the pitches picked are the ones a
 * full read would have picked.
 */
const fake = createFakeRedis(1);
const DAY = 9;
const PREV_POST = 't3_prev';

type FakeComment = {
  id: string;
  parentId: string;
  authorName: string;
  body: string;
  score: number;
  removed: boolean;
  edited: boolean;
  distinguishedBy?: string;
};

const pitchBody = (n: number) => formatPitch({ a: `cats${n}`, b: `dogs${n}`, metric: 'size' });
const comment = (id: string, score: number, body: string, extra: Partial<FakeComment> = {}): FakeComment => ({
  id, parentId: PREV_POST, authorName: `author_${id}`, body, score, removed: false, edited: false, ...extra,
});
const approval = (pitchId: string): FakeComment => ({
  id: `t1_ok_${pitchId}`, parentId: pitchId, authorName: 'mod1', body: '!approve', score: 1, removed: false, edited: false,
});

type Stub = { listing: ReturnType<typeof fakeListing<FakeComment>>; options: unknown[] };

describe('findCommunityPitches reads only as much of the thread as can matter', () => {
  const real = {
    getComments: Reflect.get(reddit, 'getComments'),
    getAppUser: Reflect.get(reddit, 'getAppUser'),
    getModerators: Reflect.get(reddit, 'getModerators'),
    getCommentById: Reflect.get(reddit, 'getCommentById'),
  };
  let replies: Record<string, FakeComment[]> = {};
  /** Comments whose replies cannot be read, as when Reddit errors on just that request. */
  const unreadable = new Set<string>();
  let stub: Stub;

  /** Installs yesterday's thread: `thread` is the listing in the order Reddit's "top" sort returns it. */
  const serve = (thread: FakeComment[]) => {
    stub = { listing: fakeListing(thread, PITCH_LISTING_PAGE_SIZE, PITCH_LISTING_LIMIT), options: [] };
    Reflect.set(reddit, 'getComments', (options: unknown) => {
      stub.options.push(options);
      return stub.listing;
    });
  };
  const find = () => quietly(() => asViewer(undefined, undefined, () => findCommunityPitches(DAY)));

  before(() => {
    fake.install();
    Reflect.set(reddit, 'getAppUser', async () => ({ username: 'subclash-app' }));
    Reflect.set(reddit, 'getModerators', () => ({ all: async () => [{ username: 'Mod1' }] }));
    Reflect.set(reddit, 'getCommentById', async (id: string) => ({
      replies: { all: async () => {
        if (unreadable.has(id)) throw new Error(`replies of ${id} unreadable`);
        return replies[id] ?? [];
      } },
    }));
  });
  after(() => {
    fake.restore();
    for (const [name, original] of Object.entries(real)) Reflect.set(reddit, name, original);
  });
  beforeEach(() => {
    fake.reset();
    fake.ops.hSet(postForDayKey(DAY - 1), { id: PREV_POST });
    replies = {};
    unreadable.clear();
  });

  /** A thread in "top" order: `qualifying` comments of score 2 or more, best first, then `low` comments of score 1. */
  const thread = (qualifying: number, low: number): FakeComment[] => [
    ...Array.from({ length: qualifying }, (_, i) => comment(`t1_q${i}`, 1000 - i, pitchBody(i))),
    ...Array.from({ length: low }, (_, i) => comment(`t1_low${i}`, 1, pitchBody(5000 + i))),
  ];

  it('asks Reddit for the top 1000 comments in pages of 100, as before', async () => {
    serve(thread(3, 0));
    await find();
    assert.deepEqual(stub.options, [{ postId: PREV_POST, sort: 'top', limit: 1000, pageSize: 100 }]);
  });

  it('reads one page of a small thread', async () => {
    serve(thread(5, 20));
    await find();
    assert.equal(stub.listing.state.requests, 1);
  });

  it('stops after one page when nothing in the thread reaches a score of 2', async () => {
    serve(thread(0, 1000));
    assert.deepEqual(await find(), []);
    assert.equal(stub.listing.state.requests, 1, 'ten pages read before');
  });

  it('reads a second page, and stops there, when only the first page holds qualifying comments', async () => {
    serve(thread(30, 970));
    await find();
    assert.equal(stub.listing.state.requests, 2, 'ten pages read before');
  });

  it('keeps reading while pages still hold a qualifying comment', async () => {
    // 250 comments at 2 or more fill pages 1 and 2 and half of page 3; page 4 is the first with none.
    serve(thread(250, 750));
    await find();
    assert.equal(stub.listing.state.requests, 4);
  });

  it('is not stopped by a pinned low-scoring comment at the head of a page', async () => {
    const pinned = comment('t1_sticky', 1, 'Back a community, then guess how the crowd splits.', { distinguishedBy: 'moderator' });
    serve([pinned, ...thread(150, 700)]);
    await find();
    // The pin leads page 1, so a read that judged a page by its first comment would stop there. Page 2
    // holds the last 51 qualifying comments, and page 3 is the first with none.
    assert.equal(stub.listing.state.requests, 3);
  });

  it('picks the same pitches a full read would: best score first, three at most, approved only', async () => {
    const all = thread(40, 960);
    // Approved: ranks 0, 2, 3 and 7. Rank 1 is not approved and rank 5 is rejected. Two score-1 pitches
    // are approved as well, one on the page that is read and one far below it: neither can count.
    for (const rank of [0, 2, 3, 7]) replies[`t1_q${rank}`] = [approval(`t1_q${rank}`)];
    replies['t1_q5'] = [approval('t1_q5'), { ...approval('t1_q5'), id: 't1_no', body: '!reject' }];
    replies['t1_low10'] = [approval('t1_low10')];
    replies['t1_low900'] = [approval('t1_low900')];
    serve(all);
    const found = await find();
    assert.deepEqual(found.map((pitch) => pitch.commentId), ['t1_q0', 't1_q2', 't1_q3']);
    assert.equal(found[0]?.sourcePostId, PREV_POST);
    assert.equal(stub.listing.state.requests, 2);
  });

  it('finds an approved pitch that sits on the second page', async () => {
    // A full first page of well-liked chatter, so the pitch is on page 2. Only the 25 best candidates are
    // ever looked up, so a pitch is out of reach unless the pages before it hold few.
    const chatter = Array.from({ length: 100 }, (_, i) => comment(`t1_chat${i}`, 1000 - i, 'what a day'));
    const late = comment('t1_late', 50, pitchBody(77));
    const low = Array.from({ length: 899 }, (_, i) => comment(`t1_low${i}`, 1, pitchBody(5000 + i)));
    replies['t1_late'] = [approval('t1_late')];
    serve([...chatter, late, ...low]);
    const found = await find();
    assert.deepEqual(found.map((pitch) => pitch.commentId), ['t1_late']);
    assert.equal(stub.listing.state.requests, 3, 'page 3 is the first with no comment of score 2 or more');
  });

  it('returns nothing, and reads nothing, for an edition with no post before it', async () => {
    fake.reset();
    serve(thread(3, 0));
    assert.deepEqual(await find(), []);
    assert.equal(stub.listing.state.requests, 0);
  });

  describe('when reading yesterday\'s thread fails', () => {
    const MINUTE = 60_000;
    /** The clock set to `minutes` after the day's post time. */
    const at = (minutes: number) => mock.timers.enable({ apis: ['Date'], now: editionPostTimeMs(DAY) + minutes * MINUTE });
    const failThread = () => Reflect.set(reddit, 'getComments', () => ({ get: async () => { throw new Error('reddit down'); } }));
    afterEach(() => mock.timers.reset());

    it('fails the build while the edition is young, so the scheduler retries instead of shipping no pitch', async () => {
      failThread();
      at(0);
      await assert.rejects(find(), /reddit down/);
      mock.timers.reset();
      at(30);
      await assert.rejects(find(), /reddit down/);
    });

    it('goes ahead without a pitch once the window has passed, so a failure that never clears cannot block the day', async () => {
      failThread();
      at(PITCH_STRICT_WINDOW_MS / MINUTE);
      assert.deepEqual(await find(), []);
      mock.timers.reset();
      at(120);
      assert.deepEqual(await find(), []);
    });

    it('allows exactly two attempts: at the post time and 30 minutes on', () => {
      assert.ok(PITCH_STRICT_WINDOW_MS > 30 * MINUTE, 'the 30 minute retry is still inside it');
      assert.ok(PITCH_STRICT_WINDOW_MS <= 60 * MINUTE, 'the 60 minute one is not');
    });

    it('fails the build for any piece of the read, not only the comment listing', async () => {
      serve(thread(1, 0));
      Reflect.set(reddit, 'getModerators', () => ({ all: async () => { throw new Error('moderators unreadable'); } }));
      at(0);
      try {
        await assert.rejects(find(), /moderators unreadable/);
      } finally {
        Reflect.set(reddit, 'getModerators', () => ({ all: async () => [{ username: 'Mod1' }] }));
      }
    });

    it('is not a failure when there is simply nothing to read: no post before it, or one that was deleted', async () => {
      at(0);
      fake.reset();
      assert.deepEqual(await find(), []);
    });

    it('fails the build early on when the replies of a candidate pitch cannot be read, as a pitch it could not judge might be the day\'s', async () => {
      replies['t1_q1'] = [approval('t1_q1')];
      unreadable.add('t1_q0');
      serve(thread(2, 0));
      at(0);
      await assert.rejects(find(), /1 pitch candidate could not be read/);
    });

    it('goes ahead with the pitches it could read after the window', async () => {
      replies['t1_q1'] = [approval('t1_q1')];
      unreadable.add('t1_q0');
      serve(thread(2, 0));
      at(PITCH_STRICT_WINDOW_MS / MINUTE);
      assert.deepEqual((await find()).map((pitch) => pitch.commentId), ['t1_q1']);
    });

    it('does not fail the build for a candidate that was read and not approved', async () => {
      serve(thread(2, 0));
      at(0);
      assert.deepEqual(await find(), []);
    });

    it('fails the build early on when the check on an approved pitch cannot be read', async () => {
      replies['t1_q0'] = [approval('t1_q0')];
      serve(thread(1, 0));
      const realGet = Reflect.get(redis, 'get');
      Reflect.set(redis, 'get', async (key: string) => {
        if (key === userCommentRefKey('t1_q0')) throw new Error('redis down');
        return realGet(key);
      });
      at(0);
      try {
        await assert.rejects(find(), /could not be read/);
      } finally {
        Reflect.set(redis, 'get', realGet);
      }
    });

    it('does not fail the build for a starter comment whose replies cannot be read', async () => {
      replies['t1_q0'] = [approval('t1_q0')];
      serve(thread(1, 0));
      fake.ops.set(promptCommentKey(PREV_POST), 't1_sticky');
      unreadable.add('t1_sticky');
      at(0);
      assert.deepEqual((await find()).map((pitch) => pitch.commentId), ['t1_q0']);
    });
  });
});
