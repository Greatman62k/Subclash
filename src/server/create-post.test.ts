import { describe, it, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { reddit, redis } from '@devvit/web/server';
import { BATTLES_PER_DAY } from '../shared/game';
import { createPost } from './core/post/create';
import { claimDailyCreation, updateOwnedDailyState } from './core/post/daily-state';
import { appCreatedPostKey, dailyCreationKey, postDeletedKey, postForDayKey } from './core/hive/keys';
import { TODAY, asViewer, freezeTime, makeBattles, quietly, unfreezeTime } from './edition-fixtures';
import { fakeListing } from './fake-listing';
import { createFakeRedis } from './fake-redis';

/**
 * The daily post's creation end to end, against the fake Redis and a stand-in for Reddit: the first
 * attempt, and every way a retry has to pick up after an attempt that did not finish. The one thing
 * it must never do is submit a second post for the same edition.
 */
const fake = createFakeRedis(1);
const APP = 'subclash-app';
const EDITION = TODAY + 1;
const HALF_HOUR = 30 * 60 * 1000;

type FakePost = { id: string; authorName: string; title: string; createdAt: Date };
type FakeComment = {
  id: string; authorName: string; body: string; stickied: boolean;
  distinguish: () => Promise<void>; delete: () => Promise<void>;
};

describe('createPost', () => {
  const real = Object.fromEntries(
    ['getNewPosts', 'getAppUser', 'submitCustomPost', 'getPostById', 'getComments', 'submitComment'].map((name) => [name, Reflect.get(reddit, name)])
  );
  let posts: FakePost[] = [];
  let hidden = new Set<string>();
  let comments: FakeComment[] = [];
  let submissions: Array<{ title: string }> = [];
  let scans = 0;
  let commentFails = false;

  const visible = () => posts.filter((post) => !hidden.has(post.id)).reverse();
  const run = (deps: Parameters<typeof createPost>[1] = ready) =>
    quietly(() => asViewer(undefined, undefined, () => createPost(false, deps)));
  const ready = {
    findPitches: async () => [],
    build: async () => makeBattles(),
  };
  const state = () => JSON.parse(fake.ops.get(dailyCreationKey(TODAY)) ?? 'null') as
    { status: string; owner: string; postId?: string; battles?: unknown[] } | null;
  const stuck = () => { commentFails = true; };

  before(() => {
    fake.install();
    Reflect.set(reddit, 'getAppUser', async () => ({ username: APP }));
    Reflect.set(reddit, 'getNewPosts', () => {
      scans += 1;
      return fakeListing(visible(), 100, 1000);
    });
    Reflect.set(reddit, 'submitCustomPost', async ({ title }: { title: string }) => {
      submissions.push({ title });
      const post = { id: `t3_posted${submissions.length}`, authorName: APP, title, createdAt: new Date() };
      posts.push(post);
      return post;
    });
    Reflect.set(reddit, 'getPostById', async (id: string) => {
      const post = posts.find((candidate) => candidate.id === id);
      if (!post) throw new Error(`no post ${id}`);
      return { ...post, delete: async () => { hidden.add(id); } };
    });
    Reflect.set(reddit, 'getComments', () => fakeListing([...comments], 100, 1000));
    Reflect.set(reddit, 'submitComment', async ({ text }: { text: string }) => {
      if (commentFails) throw new Error('comment service down');
      const comment: FakeComment = {
        id: `t1_starter${comments.length}`, authorName: APP, body: text, stickied: false,
        distinguish: async () => { comment.stickied = true; },
        delete: async () => { comments = comments.filter((candidate) => candidate !== comment); },
      };
      comments.push(comment);
      return comment;
    });
  });
  after(() => {
    fake.restore();
    for (const [name, original] of Object.entries(real)) Reflect.set(reddit, name, original);
  });
  beforeEach(() => {
    fake.reset();
    posts = [];
    hidden = new Set();
    comments = [];
    submissions = [];
    scans = 0;
    commentFails = false;
    freezeTime();
  });
  afterEach(() => unfreezeTime());

  it('submits one post, completes the day and records the post', async () => {
    const post = await run();
    assert.equal(submissions.length, 1);
    assert.ok(submissions[0]!.title.startsWith(`SubClash #${EDITION}:`));
    assert.equal(post?.id, 't3_posted1');
    assert.equal(state()?.status, 'complete');
    assert.equal(state()?.postId, 't3_posted1');
    assert.equal(fake.ops.hGet(postForDayKey(TODAY), 'id'), 't3_posted1');
    assert.equal(comments.length, 1, 'with its starter comment');
    assert.equal(scans, 0, 'a first attempt searches for nothing');
  });

  it('does nothing when the day is already complete, or while another attempt holds the lease', async () => {
    await run();
    mock.timers.tick(HALF_HOUR);
    assert.equal(await run(), null);
    assert.equal(submissions.length, 1);
    fake.reset();
    submissions = [];
    assert.ok(await claimDailyCreation(TODAY));
    assert.equal(await run(), null, 'the lease is held');
    assert.equal(submissions.length, 0);
  });

  it('records the post\'s id before it does anything else with the post, so even a hard crash keeps it', async () => {
    const realSet = Reflect.get(redis, 'set') as (...args: unknown[]) => unknown;
    let atFirstWrite: ReturnType<typeof state> = null;
    Reflect.set(redis, 'set', (key: string, ...rest: unknown[]) => {
      if (key === appCreatedPostKey('t3_posted1')) {
        // The first thing done with a new post. The state is read straight from the fake.
        atFirstWrite = JSON.parse(fake.ops.get(dailyCreationKey(TODAY)) ?? 'null');
        throw new Error('process killed');
      }
      return realSet(key, ...rest);
    });
    try {
      await assert.rejects(run(), /process killed/);
    } finally {
      Reflect.set(redis, 'set', realSet);
    }
    assert.equal((atFirstWrite as ReturnType<typeof state>)?.postId, 't3_posted1');
    assert.equal((atFirstWrite as ReturnType<typeof state>)?.status, 'prepared');
  });

  describe('a retry after the post was submitted but the attempt failed', () => {
    const failAfterSubmit = async () => {
      stuck();
      await assert.rejects(run(), /comment service down/);
      commentFails = false;
    };

    it('keeps the battles and the id of the post in the day\'s state', async () => {
      await failAfterSubmit();
      assert.equal(state()?.status, 'prepared');
      assert.equal(state()?.postId, 't3_posted1');
      assert.equal(state()?.battles?.length, BATTLES_PER_DAY);
    });

    it('is refused for 30 minutes after the failure, then adopts the same post by its id', async () => {
      await failAfterSubmit();
      mock.timers.tick(15 * 60 * 1000);
      assert.equal(await run(), null, 'the next cron run is inside the lease');
      mock.timers.tick(15 * 60 * 1000);
      const post = await run();
      assert.equal(post?.id, 't3_posted1');
      assert.equal(submissions.length, 1, 'no second post');
      assert.equal(scans, 0, 'read by id, with no search');
      assert.equal(state()?.status, 'complete');
      assert.equal(state()?.postId, 't3_posted1');
      assert.equal(comments.length, 1, 'the missing starter comment was written');
    });

    it('still adopts it when the post has since been removed from the subreddit\'s list', async () => {
      await failAfterSubmit();
      hidden.add('t3_posted1');
      mock.timers.tick(HALF_HOUR);
      const post = await run();
      assert.equal(post?.id, 't3_posted1');
      assert.equal(submissions.length, 1);
    });

    it('keeps the id through a second failure, so the next retry still reads it by id', async () => {
      await failAfterSubmit();
      mock.timers.tick(HALF_HOUR);
      stuck();
      await assert.rejects(run(), /comment service down/);
      assert.equal(state()?.postId, 't3_posted1');
      commentFails = false;
      mock.timers.tick(HALF_HOUR);
      assert.equal((await run())?.id, 't3_posted1');
      assert.equal(submissions.length, 1);
    });

    it('falls back to the search when the recorded post cannot be read', async () => {
      await failAfterSubmit();
      Reflect.set(reddit, 'getPostById', async () => { throw new Error('reddit is down'); });
      mock.timers.tick(HALF_HOUR);
      const post = await run();
      assert.equal(post?.id, 't3_posted1');
      assert.equal(scans, 1);
      assert.equal(submissions.length, 1);
    });

    it('treats a post that was deleted as final: the day is closed and never reposted', async () => {
      await failAfterSubmit();
      fake.ops.set(postDeletedKey('t3_posted1'), '1');
      mock.timers.tick(HALF_HOUR);
      assert.equal(await run(), null);
      assert.equal(state()?.status, 'complete');
      assert.equal(state()?.owner, 'deleted');
      mock.timers.tick(HALF_HOUR);
      assert.equal(await run(), null);
      assert.equal(submissions.length, 1, 'no replacement');
    });
  });

  describe('a retry after a crash before the post\'s id was recorded', () => {
    const crashedAfterSubmitting = async (battles = makeBattles()) => {
      const claim = await claimDailyCreation(TODAY);
      assert.ok(claim);
      await updateOwnedDailyState(TODAY, claim.owner, { status: 'prepared', owner: claim.owner, updatedAt: Date.now(), battles });
      mock.timers.tick(HALF_HOUR);
    };

    it('finds the post in the subreddit\'s list and adopts it', async () => {
      await crashedAfterSubmitting();
      posts.push({ id: 't3_orphan', authorName: APP, title: `SubClash #${EDITION}: cats vs dogs`, createdAt: new Date() });
      const post = await run();
      assert.equal(post?.id, 't3_orphan');
      assert.equal(submissions.length, 0, 'no second post');
      assert.equal(scans, 1);
      assert.equal(state()?.status, 'complete');
      assert.equal(state()?.postId, 't3_orphan');
    });

    it('does not take another edition\'s post or someone else\'s, and submits exactly one of its own', async () => {
      await crashedAfterSubmitting();
      posts.push({ id: 't3_yesterday', authorName: APP, title: `SubClash #${EDITION - 1}: cats vs dogs`, createdAt: new Date() });
      posts.push({ id: 't3_copycat', authorName: 'someone', title: `SubClash #${EDITION}: cats vs dogs`, createdAt: new Date() });
      const post = await run();
      assert.equal(submissions.length, 1);
      assert.equal(post?.id, 't3_posted1');
    });

    it('submits exactly one when nothing was submitted', async () => {
      await crashedAfterSubmitting();
      await run();
      assert.equal(submissions.length, 1);
      mock.timers.tick(HALF_HOUR);
      assert.equal(await run(), null);
      assert.equal(submissions.length, 1);
    });

    it('does not rebuild the battles it already prepared', async () => {
      await crashedAfterSubmitting();
      let built = 0;
      await run({ findPitches: async () => { built += 1; return []; }, build: async () => { built += 1; return makeBattles(); } });
      assert.equal(built, 0);
    });
  });

  describe('a build that fails before anything is submitted', () => {
    it('leaves the day pending, submits nothing, and builds again 30 minutes later', async () => {
      await assert.rejects(run({ findPitches: async () => { throw new Error('reddit is down'); }, build: ready.build }), /reddit is down/);
      assert.equal(submissions.length, 0);
      assert.equal(state()?.status, 'pending');
      assert.equal(state()?.battles, undefined);
      mock.timers.tick(HALF_HOUR);
      assert.equal((await run())?.id, 't3_posted1');
      assert.equal(submissions.length, 1);
    });

    it('fails when too few battles can be built, and does not post a short edition', async () => {
      await assert.rejects(run({ findPitches: ready.findPitches, build: async () => makeBattles().slice(0, 1) }), /Only 1 of/);
      assert.equal(submissions.length, 0);
    });
  });

  describe('between midnight and the post time UTC, when yesterday\'s edition is still the live one', () => {
    const atNight = () => mock.timers.setTime(Date.UTC(2026, 11, 9, 3, 0));

    it('still creates the live edition\'s post when it never went up', async () => {
      atNight();
      const post = await run();
      assert.equal(post?.id, 't3_posted1');
      assert.ok(submissions[0]!.title.startsWith(`SubClash #${EDITION}:`), 'the live edition, not a new one');
    });

    it('does nothing when the live edition is already complete', async () => {
      await run();
      atNight();
      assert.equal(await run(), null);
      assert.equal(submissions.length, 1);
    });
  });

  it('a test post takes no lease, records no day and carries the [TEST] mark', async () => {
    const post = await quietly(() => asViewer(undefined, undefined, () => createPost(true, ready)));
    assert.ok(post);
    assert.ok(submissions[0]!.title.startsWith('[TEST] SubClash'));
    assert.equal(state(), null);
  });
});
