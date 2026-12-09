import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { reddit } from '@devvit/web/server';
import { STARTER_SCAN_LIMIT, STARTER_SCAN_PAGE_SIZE, ensureStarterComment } from './core/post/starter-comment';
import { postDeletedKey, promptCommentKey, promptSuppressedKey } from './core/hive/keys';
import { asViewer, makeBattles, quietly } from './edition-fixtures';
import { fakeListing } from './fake-listing';
import { createFakeRedis } from './fake-redis';

/**
 * The pinned starter comment is looked for, and confirmed, in the post's comments. It is the app's
 * first comment on the post, so the look reads oldest first and stops where it finds it, and the
 * confirmation of a comment just written reads newest first for the same reason. These pin what each
 * costs on a quiet and a busy thread, and that the decisions the reads feed are unchanged.
 */
const fake = createFakeRedis(1);
const POST = 't3_starter';
const APP = 'subclash-app';
const BODY_START = 'Back a community, then guess how the crowd splits.';

type FakeComment = {
  id: string;
  authorName: string;
  body: string;
  stickied: boolean;
  distinguished: number;
  deleted: boolean;
  distinguish: (sticky: boolean) => Promise<void>;
  delete: () => Promise<void>;
};

const makeComment = (id: string, authorName: string, body: string, stickied = true): FakeComment => {
  const comment: FakeComment = {
    id, authorName, body, stickied, distinguished: 0, deleted: false,
    distinguish: async () => { comment.distinguished += 1; comment.stickied = true; },
    delete: async () => { comment.deleted = true; },
  };
  return comment;
};
const crowd = (count: number, prefix = 'c'): FakeComment[] =>
  Array.from({ length: count }, (_, i) => makeComment(`t1_${prefix}${i}`, `user${i}`, `a comment ${i}`, false));
const starter = (id = 't1_starter') => makeComment(id, APP, `${BODY_START} The stats are locked in.`);

describe('ensureStarterComment', () => {
  const real = {
    getComments: Reflect.get(reddit, 'getComments'),
    getAppUser: Reflect.get(reddit, 'getAppUser'),
    submitComment: Reflect.get(reddit, 'submitComment'),
  };
  let listings: Array<{ sort: unknown; limit: unknown; pageSize: unknown; requests: () => number }> = [];
  let thread: FakeComment[] = [];
  let submitted: FakeComment[] = [];

  /** `oldestFirst` is the thread as Reddit's "old" sort returns it; "new" returns it reversed. */
  const serve = (oldestFirst: FakeComment[]) => {
    thread = oldestFirst;
    Reflect.set(reddit, 'getComments', (options: { sort: string; limit: number; pageSize: number }) => {
      const ordered = options.sort === 'new' ? [...thread].reverse() : [...thread];
      const listing = fakeListing(ordered, options.pageSize, options.limit);
      listings.push({ sort: options.sort, limit: options.limit, pageSize: options.pageSize, requests: () => listing.state.requests });
      return listing;
    });
  };
  const run = () => quietly(() => asViewer(POST, undefined, () => ensureStarterComment(POST, makeBattles())));
  const requests = () => listings.reduce((sum, listing) => sum + listing.requests(), 0);

  before(() => {
    fake.install();
    Reflect.set(reddit, 'getAppUser', async () => ({ username: APP }));
    Reflect.set(reddit, 'submitComment', async ({ text }: { text: string }) => {
      const comment = makeComment(`t1_new${submitted.length}`, APP, text, false);
      submitted.push(comment);
      thread = [...thread, comment];
      return comment;
    });
  });
  after(() => {
    fake.restore();
    for (const [name, original] of Object.entries(real)) Reflect.set(reddit, name, original);
  });
  beforeEach(() => {
    fake.reset();
    listings = [];
    submitted = [];
    thread = [];
  });

  describe('when the post already has its starter comment', () => {
    it('finds it on the first page of a busy thread, reading oldest first, and confirms it the same way', async () => {
      const existing = starter();
      serve([existing, ...crowd(950)]);
      await run();
      assert.deepEqual(listings.map((listing) => listing.sort), ['old', 'old']);
      assert.ok(listings.every((listing) => listing.limit === STARTER_SCAN_LIMIT && listing.pageSize === STARTER_SCAN_PAGE_SIZE));
      assert.equal(requests(), 2, 'one request to find it, one to confirm it, however many comments follow');
      assert.equal(submitted.length, 0);
      assert.equal(fake.ops.get(promptCommentKey(POST)), 't1_starter');
    });

    it('finds it by the id stored for it, whatever its text', async () => {
      const existing = makeComment('t1_pointer', 'someone', 'edited text');
      serve([...crowd(3), existing]);
      fake.ops.set(promptCommentKey(POST), 't1_pointer');
      await run();
      assert.equal(submitted.length, 0);
      assert.equal(fake.ops.get(promptCommentKey(POST)), 't1_pointer');
    });

    it('pins it again when it is no longer pinned', async () => {
      const existing = starter();
      existing.stickied = false;
      serve([existing, ...crowd(2)]);
      await run();
      assert.ok(existing.distinguished >= 1);
      assert.equal(existing.stickied, true);
    });

    it('does not mistake someone else\'s comment with the same opening for it', async () => {
      const impostor = makeComment('t1_fake', 'someone_else', `${BODY_START} ha`);
      serve([impostor]);
      await run();
      assert.equal(submitted.length, 1, 'the app writes its own');
    });

    it('still finds it on a thread longer than the scan limit, which reading newest first could not reach', async () => {
      const existing = starter();
      serve([existing, ...crowd(STARTER_SCAN_LIMIT + 400)]);
      await run();
      assert.equal(submitted.length, 0);
      assert.equal(requests(), 2);
    });
  });

  describe('when it is gone', () => {
    it('leaves a removed one removed and stops the app writing another, after reading the whole small thread', async () => {
      serve(crowd(30));
      fake.ops.set(promptCommentKey(POST), 't1_removed');
      await run();
      assert.equal(submitted.length, 0);
      assert.equal(fake.ops.get(promptCommentKey(POST)), undefined, 'the stale pointer is dropped');
      assert.equal(fake.ops.get(promptSuppressedKey(POST)), '1');
    });

    it('leaves the pointer alone when the read hit the limit without seeing it', async () => {
      serve(crowd(STARTER_SCAN_LIMIT + 5));
      fake.ops.set(promptCommentKey(POST), 't1_unseen');
      await run();
      assert.equal(submitted.length, 0);
      assert.equal(fake.ops.get(promptCommentKey(POST)), 't1_unseen');
      assert.equal(fake.ops.get(promptSuppressedKey(POST)), undefined);
      assert.equal(requests(), STARTER_SCAN_LIMIT / STARTER_SCAN_PAGE_SIZE, 'the read stopped at the limit');
    });
  });

  describe('when the post has none yet', () => {
    it('writes one, pins it, and confirms it with a single request on a busy thread', async () => {
      serve(crowd(400));
      await run();
      assert.equal(submitted.length, 1);
      assert.equal(submitted[0]!.stickied, true);
      assert.equal(fake.ops.get(promptCommentKey(POST)), 't1_new0');
      assert.deepEqual(listings.map((listing) => listing.sort), ['old', 'new']);
      assert.equal(listings[1]!.requests(), 1, 'the new comment is on the newest page');
      assert.equal(submitted[0]!.deleted, false);
    });

    it('does not write one for a post that was deleted, or when the prompt was suppressed', async () => {
      serve([]);
      fake.ops.set(postDeletedKey(POST), '1');
      await run();
      fake.ops.del(postDeletedKey(POST));
      fake.ops.set(promptSuppressedKey(POST), '1');
      await run();
      assert.equal(submitted.length, 0);
      assert.equal(listings.length, 0, 'nothing was read either');
    });

    it('takes the comment back when the post is deleted while it is being written', async () => {
      serve([]);
      Reflect.set(reddit, 'submitComment', async ({ text }: { text: string }) => {
        const comment = makeComment('t1_late', APP, text, false);
        thread = [...thread, comment];
        submitted.push(comment);
        fake.ops.set(postDeletedKey(POST), '1');
        return comment;
      });
      await run();
      assert.equal(submitted[0]!.deleted, true);
      assert.equal(fake.ops.get(promptCommentKey(POST)), undefined);
    });
  });
});
