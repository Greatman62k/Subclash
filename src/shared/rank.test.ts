import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_LEVEL,
  MAX_STORED_XP,
  MAX_TOTAL_EVER,
  PERFECT_DAY_XP,
  PITCH_MASTER_NAME,
  PITCH_MASTER_PICKS,
  PITCH_PICKED_XP,
  RANK_NAMES,
  STREAK_XP_DAYS,
  STREAK_XP_PER_DAY,
  cleanXp,
  isPitchMaster,
  rankFor,
  xpForDay,
  xpToReach,
} from './game.js';

describe('xpForDay', () => {
  it('is the points on a first day with nothing extra', () => {
    assert.equal(xpForDay({ total: 212, streak: 1, perfect: false }), 212);
  });

  it('adds 10 for each streak day after the first', () => {
    assert.equal(
      xpForDay({ total: 100, streak: 4, perfect: false }),
      100 + 3 * STREAK_XP_PER_DAY
    );
  });

  it('stops the streak bonus after the cap', () => {
    const capped = xpForDay({
      total: 100,
      streak: 1 + STREAK_XP_DAYS,
      perfect: false,
    });
    assert.equal(xpForDay({ total: 100, streak: 400, perfect: false }), capped);
    assert.equal(capped, 100 + STREAK_XP_DAYS * STREAK_XP_PER_DAY);
  });

  it('adds the perfect-day bonus', () => {
    assert.equal(
      xpForDay({ total: 300, streak: 1, perfect: true }),
      300 + PERFECT_DAY_XP
    );
  });

  it('never goes negative or non-finite on odd input', () => {
    assert.equal(xpForDay({ total: -20, streak: 0, perfect: false }), 0);
    assert.equal(
      xpForDay({ total: Number.NaN, streak: Number.NaN, perfect: false }),
      0
    );
    // Clamped to the most any day can pay, which is a Showdown day's 400.
    assert.equal(xpForDay({ total: 9999, streak: 1, perfect: false }), MAX_TOTAL_EVER);
  });
});

describe('xpToReach', () => {
  it('starts at 0 and grows', () => {
    assert.deepEqual([1, 2, 3, 4, 5].map(xpToReach), [0, 100, 300, 600, 1000]);
  });

  it('clamps outside the level range', () => {
    assert.equal(xpToReach(0), 0);
    assert.equal(xpToReach(MAX_LEVEL + 5), xpToReach(MAX_LEVEL));
  });
});

describe('rankFor', () => {
  it('starts as a Rookie with a full width to cover', () => {
    const r = rankFor(0);
    assert.equal(r.level, 1);
    assert.equal(r.name, 'Rookie');
    assert.equal(r.toNext, 100);
    assert.equal(r.frac, 0);
    assert.equal(r.nextName, 'Scrapper');
  });

  it('is 1 XP short of a level, then on it', () => {
    assert.equal(rankFor(99).level, 1);
    assert.equal(rankFor(99).toNext, 1);
    const on = rankFor(100);
    assert.equal(on.level, 2);
    assert.equal(on.into, 0);
    assert.equal(on.toNext, 200);
  });

  it('reports the share of the level already earned', () => {
    const r = rankFor(200); // halfway from 100 to 300
    assert.equal(r.level, 2);
    assert.equal(r.frac, 0.5);
  });

  it('can jump several levels at once', () => {
    assert.equal(rankFor(1000).level, 5);
  });

  it('tops out with a full bar and nothing to go', () => {
    const r = rankFor(xpToReach(MAX_LEVEL) + 777);
    assert.equal(r.level, MAX_LEVEL);
    assert.equal(r.name, RANK_NAMES[MAX_LEVEL - 1]);
    assert.equal(r.max, true);
    assert.equal(r.toNext, 0);
    assert.equal(r.frac, 1);
    assert.equal(r.nextName, null);
  });

  it('treats bad input as no XP and caps a runaway value', () => {
    assert.equal(rankFor(-5).level, 1);
    assert.equal(rankFor(Number.NaN).xp, 0);
    assert.equal(cleanXp(Number.POSITIVE_INFINITY), 0);
    assert.equal(cleanXp(5e12), MAX_STORED_XP);
  });

  it('gives every level a name and a width that matches the thresholds', () => {
    for (let level = 1; level < MAX_LEVEL; level++) {
      const r = rankFor(xpToReach(level));
      assert.equal(r.level, level);
      assert.ok(r.name.length > 0);
      assert.equal(r.span, xpToReach(level + 1) - xpToReach(level));
    }
  });
});

describe('the picked-pitch bonus', () => {
  it('is a whole, positive number of XP that is not part of a day\'s XP', () => {
    assert.ok(Number.isInteger(PITCH_PICKED_XP) && PITCH_PICKED_XP > 0);
    // A day's XP never includes it: it is banked when the pitch is picked, not when a day closes.
    assert.equal(xpForDay({ total: 0, streak: 1, perfect: false }), 0);
  });

  it('is enough to lift a brand-new player out of Rookie, and no more than a single day is worth', () => {
    assert.ok(rankFor(PITCH_PICKED_XP).level >= 2);
    assert.ok(PITCH_PICKED_XP < MAX_TOTAL_EVER);
  });

  it('earns the Pitch Master badge from the first pick', () => {
    assert.equal(PITCH_MASTER_NAME, 'Pitch Master');
    assert.equal(isPitchMaster(PITCH_MASTER_PICKS - 1), false);
    assert.equal(isPitchMaster(PITCH_MASTER_PICKS), true);
    assert.equal(isPitchMaster(PITCH_MASTER_PICKS + 5), true);
  });

  it('never grants the badge for bad input', () => {
    assert.equal(isPitchMaster(0), false);
    assert.equal(isPitchMaster(-3), false);
    assert.equal(isPitchMaster(Number.NaN), false);
  });
});
