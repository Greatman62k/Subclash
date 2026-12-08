import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { purgeAppPostData } from './core/hive/post-meta.js';
import {
  commentedKey,
  interactionGuardKey,
  pitchedKey,
  postDeletedKey,
  resultsKey,
  testStreakKey,
  userCommentRefKey,
  userCommentsKey,
} from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

// A big edition: purging must page through its players, never read the whole
// plays hash, and delete in bounded batches.
const fake = createFakeRedis(1);
const POST = 't3_big';
const PLAYERS = 2500;
const COMMENTS = 400;

describe('purgeAppPostData on an edition with thousands of players', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  const seed = () => {
    const plays: Record<string, string> = {};
    for (let i = 0; i < PLAYERS; i++) {
      const name = `p${i}`;
      plays[name] = '{}';
      fake.ops.set(testStreakKey(POST, name), '1');
      fake.ops.set(interactionGuardKey(commentedKey(POST), name), '1');
      fake.ops.set(interactionGuardKey(pitchedKey(POST), name), '1');
    }
    fake.ops.hSet(resultsKey(POST), plays);
    const index: Record<string, string> = {};
    for (let i = 0; i < COMMENTS; i++) {
      index[`t1_c${i}`] = '1';
      fake.ops.set(userCommentRefKey(`t1_c${i}`), '{}');
    }
    fake.ops.hSet(userCommentsKey(POST), index);
    fake.ops.set('user:p1:streak', '5'); // lifetime data that must survive
  };

  it('removes every per-player key without reading the plays hash whole', async () => {
    seed();
    await purgeAppPostData(POST);
    assert.equal(fake.has(resultsKey(POST)), false);
    assert.equal(fake.has(userCommentsKey(POST)), false);
    for (const i of [0, 1, 1249, 2499]) {
      assert.equal(fake.has(testStreakKey(POST, `p${i}`)), false);
      assert.equal(fake.has(interactionGuardKey(commentedKey(POST), `p${i}`)), false);
      assert.equal(fake.has(interactionGuardKey(pitchedKey(POST), `p${i}`)), false);
    }
    for (const i of [0, 199, 399]) assert.equal(fake.has(userCommentRefKey(`t1_c${i}`)), false);
    assert.equal(fake.ops.get('user:p1:streak'), '5', 'lifetime streaks are kept');
    assert.equal(fake.ops.get(postDeletedKey(POST)), '1', 'the deletion tombstone is set');
    assert.equal(fake.keyCount(), 2, 'only the lifetime streak and the tombstone remain');
    assert.equal(fake.hGetAllKeys.includes(resultsKey(POST)), false);
    assert.equal(fake.hGetAllKeys.includes(userCommentsKey(POST)), false);
  });

  it('deletes in bounded batches', async () => {
    seed();
    await purgeAppPostData(POST);
    assert.ok(Math.max(...fake.delCalls) <= 100, `a batch held ${Math.max(...fake.delCalls)} keys`);
    assert.ok(fake.maxDelInFlight() <= 12, `${fake.maxDelInFlight()} deletes ran at once`);
  });
});
