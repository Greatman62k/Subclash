import { describe, it } from 'node:test';
import assert from 'node:assert';
import { BADGES } from '../format.js';
import { flameTier, streakLine } from './flame-tier.js';

describe('flameTier', () => {
  it('has no flame without a streak', () => {
    assert.strictEqual(flameTier(0), null);
    assert.strictEqual(flameTier(-2), null);
    assert.strictEqual(flameTier(Number.NaN), null);
  });

  it('is an ember until the first badge, then one tier per badge', () => {
    const [b1, b2, b3] = BADGES.map((b) => b.days) as [number, number, number];
    assert.strictEqual(flameTier(1), 'ember');
    assert.strictEqual(flameTier(b1 - 1), 'ember');
    assert.strictEqual(flameTier(b1), 'lit');
    assert.strictEqual(flameTier(b2 - 1), 'lit');
    assert.strictEqual(flameTier(b2), 'blaze');
    assert.strictEqual(flameTier(b3 - 1), 'blaze');
    assert.strictEqual(flameTier(b3), 'inferno');
    assert.strictEqual(flameTier(500), 'inferno');
  });
});

describe('streakLine', () => {
  it('says what is next for the streak', () => {
    assert.deepStrictEqual(streakLine(1), { title: 'Streak started', hint: '2 more days for Regular' });
    assert.deepStrictEqual(streakLine(6), { title: '6-day streak', hint: '1 more day for Loyal' });
  });

  it('has nothing left to chase at the top badge', () => {
    assert.deepStrictEqual(streakLine(20), { title: '20-day streak', hint: 'Top streak badge earned' });
  });
});
