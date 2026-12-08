import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readBests, readXp, recordBestsForDay } from './core/bests.js';
import { bestKey } from './core/hive/keys.js';
import { xpForDay } from '../shared/game.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();

describe('banking XP when an edition is finalized', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('starts at zero and not yet counted', async () => {
    assert.deepEqual(await readXp('t3_a', 'sam'), {
      banked: 0,
      counted: false,
    });
  });

  it('banks the day once, and marks the edition counted', async () => {
    await recordBestsForDay('t3_a', 'sam', 212, 3, false);
    const gain = xpForDay({ total: 212, streak: 3, perfect: false });
    assert.equal(gain, 232);
    assert.deepEqual(await readXp('t3_a', 'sam'), {
      banked: gain,
      counted: true,
    });
  });

  it('does not bank the same edition twice, even when visited at once', async () => {
    await Promise.all(
      Array.from({ length: 10 }, () =>
        recordBestsForDay('t3_a', 'sam', 100, 1, true)
      )
    );
    assert.equal(
      (await readXp('t3_a', 'sam'))?.banked,
      xpForDay({ total: 100, streak: 1, perfect: true })
    );
  });

  it('adds up across editions, and another edition is not counted yet', async () => {
    await recordBestsForDay('t3_a', 'sam', 100, 1, false);
    await recordBestsForDay('t3_b', 'sam', 150, 2, true);
    const total = 100 + (150 + 10 + 50);
    assert.deepEqual(await readXp('t3_b', 'sam'), {
      banked: total,
      counted: true,
    });
    assert.deepEqual(await readXp('t3_c', 'sam'), {
      banked: total,
      counted: false,
    });
  });

  it('keeps one player apart from another', async () => {
    await recordBestsForDay('t3_a', 'sam', 100, 1, false);
    assert.deepEqual(await readXp('t3_a', 'kim'), {
      banked: 0,
      counted: false,
    });
  });

  it('leaves the personal bests exactly as they were', async () => {
    const withXp = await recordBestsForDay('t3_a', 'sam', 180, 2, true);
    assert.deepEqual(withXp, { day: 180, streak: 2, perfect: 1, broke: [] });
    assert.deepEqual(await readBests('sam'), {
      day: 180,
      streak: 2,
      perfect: 1,
      broke: [],
    });
  });

  it('reads an older bests hash with no xp field as zero', async () => {
    fake.ops.hSet(bestKey('old'), { day: '120', streak: '2', perfect: '0' });
    assert.deepEqual(await readXp('t3_a', 'old'), {
      banked: 0,
      counted: false,
    });
  });
});
