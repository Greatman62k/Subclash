import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BATTLES_PER_DAY, gameDayFor } from '../shared/game.js';
import type { Pick } from '../shared/game.js';
import { commitPlay } from './core/hive/play.js';
import { aggKey, aggVersionKey, resultsKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const POST = 't3_crowd';
const picksFor = (i: number): Pick[] =>
  Array.from({ length: BATTLES_PER_DAY }, (_, b) => ({ side: (i + b) % 2 ? 'A' : 'B', guessA: 50 }));
const day = () => gameDayFor(new Date());
const commit = (username: string, i: number) =>
  commitPlay(POST, username, { picks: picksFor(i), day: day(), streakKey: `user:${username}:streak` });

describe('commitPlay under simultaneous players', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  for (const players of [10, 50, 1000]) {
    it(`saves every one of ${players} players who lock in at once`, async () => {
      fake.ops.set(aggVersionKey(POST), '2'); // skip the legacy aggregate migration
      const results = await Promise.allSettled(
        Array.from({ length: players }, (_, i) => commit(`player${i}`, i))
      );
      const failed = results.filter((r) => r.status === 'rejected');
      assert.equal(failed.length, 0, `${failed.length} commits failed`);
      assert.ok(results.every((r) => r.status === 'fulfilled' && r.value.claimed));

      // The stored plays and the crowd counters agree with each other.
      assert.equal(Object.keys(fake.ops.hGetAll(resultsKey(POST))).length, players);
      const agg = fake.ops.hGetAll(aggKey(POST));
      assert.equal(Number(agg['n']), players);
      for (let b = 0; b < BATTLES_PER_DAY; b++) {
        const expectA = Array.from({ length: players }, (_, i) => i).filter((i) => (i + b) % 2).length;
        assert.equal(Number(agg[`a${b}`] ?? 0), expectA, `a${b}`);
        assert.equal(Number(agg[`b${b}`] ?? 0), players - expectA, `b${b}`);
      }
    });
  }

  it('saves 1000 players of a brand-new edition, before its aggregate is migrated', async () => {
    const results = await Promise.allSettled(Array.from({ length: 1000 }, (_, i) => commit(`player${i}`, i)));
    assert.equal(results.filter((r) => r.status === 'rejected').length, 0);
    assert.equal(Number(fake.ops.hGetAll(aggKey(POST))['n']), 1000);
    assert.equal(Object.keys(fake.ops.hGetAll(resultsKey(POST))).length, 1000);
  });

  it('never WATCHes the shared plays or counter hashes', async () => {
    fake.ops.set(aggVersionKey(POST), '2');
    await Promise.all(Array.from({ length: 50 }, (_, i) => commit(`player${i}`, i)));
    assert.equal(fake.watchedKeys.has(resultsKey(POST)), false);
    assert.equal(fake.watchedKeys.has(aggKey(POST)), false);
  });

  it('counts a player who submits twice at the same moment only once', async () => {
    fake.ops.set(aggVersionKey(POST), '2');
    const results = await Promise.all(Array.from({ length: 20 }, () => commit('solo', 1)));
    assert.equal(results.filter((r) => r.claimed).length, 1);
    assert.equal(Object.keys(fake.ops.hGetAll(resultsKey(POST))).length, 1);
    assert.equal(Number(fake.ops.hGetAll(aggKey(POST))['n']), 1);
  });

  it('does not count a player who already played earlier', async () => {
    fake.ops.set(aggVersionKey(POST), '2');
    const first = await commit('early', 0);
    const again = await commit('early', 1);
    assert.equal(first.claimed, true);
    assert.equal(again.claimed, false);
    assert.equal(Number(fake.ops.hGetAll(aggKey(POST))['n']), 1);
  });
});
