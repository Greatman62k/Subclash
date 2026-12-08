import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CHART_CELLS } from '../shared/chart.js';
import { gameDayFor } from '../shared/game.js';
import { placeOnChart, readChartCounts } from './core/chart.js';
import { closedKey, postDeletedKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const POST = 't3_chart';
const day = () => gameDayFor(new Date());
const voters = () => fake.ops.hGetAll(`h:${POST}:charted`);

describe('placeOnChart under simultaneous players', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  for (const players of [10, 50, 1000]) {
    it(`records all ${players} players who vote at once, with matching counts`, async () => {
      const results = await Promise.allSettled(
        Array.from({ length: players }, (_, i) => placeOnChart(POST, `p${i}`, i % CHART_CELLS, day()))
      );
      assert.equal(results.filter((r) => r.status === 'rejected').length, 0);
      assert.ok(results.every((r) => r.status === 'fulfilled' && r.value === true));
      assert.equal(Object.keys(voters()).length, players);
      const counts = await readChartCounts(POST);
      assert.equal(counts.reduce((sum, n) => sum + n, 0), players);
      for (let cell = 0; cell < CHART_CELLS; cell++) {
        const expected = Array.from({ length: players }, (_, i) => i % CHART_CELLS).filter((c) => c === cell).length;
        assert.equal(counts[cell], expected, `cell ${cell}`);
      }
    });
  }

  it('counts a player who votes twice at once, or later with another square, only once', async () => {
    await Promise.all(Array.from({ length: 20 }, () => placeOnChart(POST, 'solo', 3, day())));
    assert.equal(await placeOnChart(POST, 'solo', 5, day()), true);
    const counts = await readChartCounts(POST);
    assert.equal(counts.reduce((sum, n) => sum + n, 0), 1);
    assert.equal(counts[3], 1);
    assert.equal(voters()['solo'], '3');
  });

  it('never leaves a vote without its count, or a count without its vote', async () => {
    fake.failNextExec();
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) => placeOnChart(POST, `p${i}`, i % CHART_CELLS, day()))
    );
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
    const counts = await readChartCounts(POST);
    assert.equal(counts.reduce((sum, n) => sum + n, 0), Object.keys(voters()).length);
    assert.equal(Object.keys(voters()).length, 29);
  });

  it('claims and counts in one transaction, so nothing is written outside it', async () => {
    // A single failed EXEC must leave no trace at all: no square, no count, no guard.
    fake.failNextExec();
    await assert.rejects(() => placeOnChart(POST, 'crash', 4, day()));
    assert.equal(fake.has(`h:${POST}:charted`), false);
    assert.equal(fake.has(`h:${POST}:chart`), false);
  });

  it('never WATCHes the shared voters or counts hashes', async () => {
    await Promise.all(Array.from({ length: 50 }, (_, i) => placeOnChart(POST, `p${i}`, i % CHART_CELLS, day())));
    assert.equal(fake.watchedKeys.has(`h:${POST}:charted`), false);
    assert.equal(fake.watchedKeys.has(`h:${POST}:chart`), false);
  });

  it('keeps a retention limit on both hashes', async () => {
    await placeOnChart(POST, 'ttl', 0, day());
    assert.ok((fake.ttl(`h:${POST}:charted`) ?? 0) > 0);
    assert.ok((fake.ttl(`h:${POST}:chart`) ?? 0) > 0);
  });

  it('records nothing once the edition is closed or deleted', async () => {
    fake.ops.set(closedKey(POST), '1');
    assert.equal(await placeOnChart(POST, 'late', 1, day()), false);
    fake.ops.del(closedKey(POST));
    fake.ops.set(postDeletedKey(POST), '1');
    assert.equal(await placeOnChart(POST, 'late', 1, day()), false);
    assert.deepEqual(voters(), {});
    assert.equal(fake.has(`h:${POST}:chart`), false);
  });

  it('gives the square back when the count cannot be recorded', async () => {
    fake.failNextExec();
    await assert.rejects(() => placeOnChart(POST, 'unlucky', 2, day()));
    assert.deepEqual(voters(), {});
    assert.equal((await readChartCounts(POST)).reduce((sum, n) => sum + n, 0), 0);
    // A retry then succeeds and counts once.
    assert.equal(await placeOnChart(POST, 'unlucky', 2, day()), true);
    assert.equal((await readChartCounts(POST))[2], 1);
  });
});
