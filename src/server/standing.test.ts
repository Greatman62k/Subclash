import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readBeat, recordBestsForDay } from './core/bests.js';
import { finalizedKey, scoreDistKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const POST = 't3_standing';

describe('the day\'s score counts and readBeat', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('counts each player once on their total, even when visited twice at once', async () => {
    await Promise.all(Array.from({ length: 6 }, () => recordBestsForDay(POST, 'solo', 180, 1, false)));
    await recordBestsForDay(POST, 'other', 180, 1, false);
    await recordBestsForDay(POST, 'third', 90, 1, false);
    const counts = fake.ops.hGetAll(scoreDistKey(POST));
    assert.deepEqual(counts, { '180': '2', '90': '1' });
  });

  it('holds only totals and counts, never a username', async () => {
    await recordBestsForDay(POST, 'someone', 120, 1, false);
    const raw = JSON.stringify(fake.ops.hGetAll(scoreDistKey(POST)));
    assert.ok(!raw.includes('someone'));
  });

  it('says nothing before the edition is finalized', async () => {
    for (let i = 0; i < 12; i++) await recordBestsForDay(POST, `p${i}`, 100 + i, 1, false);
    assert.equal(await readBeat(POST, 105, 12), null);
  });

  it('reports the standing once finalized and complete', async () => {
    for (let i = 0; i < 12; i++) await recordBestsForDay(POST, `p${i}`, 100 + i, 1, false);
    fake.ops.set(finalizedKey(POST), '3');
    const beat = await readBeat(POST, 105, 12);
    assert.ok(beat);
    assert.equal(beat.players, 12);
    // 105 beats the five lower scores (100..104) out of the 11 others.
    assert.equal(beat.percent, Math.round((100 * 5) / 11));
  });

  it('says nothing from a partial run (far fewer counted than played)', async () => {
    for (let i = 0; i < 12; i++) await recordBestsForDay(POST, `p${i}`, 100 + i, 1, false);
    fake.ops.set(finalizedKey(POST), '3');
    assert.equal(await readBeat(POST, 105, 100), null);
  });
});
