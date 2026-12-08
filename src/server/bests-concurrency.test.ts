import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { recordBestsForDay } from './core/bests.js';
import { bestKey, finalizedUsersKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const POST = 't3_finalize';

describe('recordBestsForDay with a whole finalize batch at once', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  for (const players of [5, 20, 200]) {
    it(`finalizes ${players} players at once`, async () => {
      const results = await Promise.allSettled(
        Array.from({ length: players }, (_, i) => recordBestsForDay(POST, `p${i}`, 10 + i, 1, false))
      );
      const failed = results.filter((r) => r.status === 'rejected').length;
      const marked = Object.keys(fake.ops.hGetAll(finalizedUsersKey(POST))).length;
      console.log(`${players} players: ${players - failed} ok, ${failed} failed, ${marked} marked`);
      assert.equal(failed, 0);
      assert.equal(marked, players);
      assert.equal(fake.ops.hGetAll(bestKey('p0'))['day'], '10');
    });
  }

  it('does not WATCH the shared finalized-users hash', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => recordBestsForDay(POST, `p${i}`, 5, 1, false)));
    assert.equal(fake.watchedKeys.has(finalizedUsersKey(POST)), false);
  });

  it('scores the same player once when visited twice at the same moment', async () => {
    await Promise.all(Array.from({ length: 10 }, () => recordBestsForDay(POST, 'solo', 7, 2, false)));
    const best = fake.ops.hGetAll(bestKey('solo'));
    assert.equal(best['day'], '7');
    assert.equal(Object.keys(fake.ops.hGetAll(finalizedUsersKey(POST))).length, 1);
  });
});
