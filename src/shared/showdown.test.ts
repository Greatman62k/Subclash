import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BATTLES_PER_DAY,
  MAX_TOTAL,
  MAX_TOTAL_EVER,
  SHOWDOWN_FROM_DAY,
  battleWeight,
  dayForEdition,
  editionFor,
  hasShowdown,
  maxPointsFor,
  maxTotalFor,
  scoreBattle,
  scoreCall,
  scoreCrowd,
} from './game.js';

const LAST = BATTLES_PER_DAY - 1;

describe('the Showdown', () => {
  it('starts on its cutoff day and never touches an earlier one', () => {
    assert.equal(hasShowdown(SHOWDOWN_FROM_DAY - 1), false);
    assert.equal(hasShowdown(SHOWDOWN_FROM_DAY), true);
    assert.equal(hasShowdown(SHOWDOWN_FROM_DAY + 30), true);
  });

  it('doubles only the last battle of a day that has one', () => {
    for (let i = 0; i < BATTLES_PER_DAY; i++) {
      assert.equal(battleWeight(SHOWDOWN_FROM_DAY - 1, i), 1);
      assert.equal(battleWeight(SHOWDOWN_FROM_DAY, i), i === LAST ? 2 : 1);
    }
  });

  it('keeps the old top score before the cutoff and raises it after', () => {
    assert.equal(maxTotalFor(SHOWDOWN_FROM_DAY - 1), MAX_TOTAL);
    assert.equal(maxTotalFor(SHOWDOWN_FROM_DAY), 400);
    assert.equal(maxTotalFor(SHOWDOWN_FROM_DAY), MAX_TOTAL_EVER);
    assert.equal(maxPointsFor(SHOWDOWN_FROM_DAY, LAST), 200);
    assert.equal(maxPointsFor(SHOWDOWN_FROM_DAY, 0), 100);
  });

  it('is the same day for an edition and its day number', () => {
    assert.equal(dayForEdition(editionFor(5)), 5);
    assert.equal(dayForEdition(editionFor(0)), 0);
  });
});

describe('scoreBattle', () => {
  it('pays exactly what the plain call and crowd scores pay on an ordinary battle', () => {
    for (const [guess, crowd] of [[50, 50], [62, 55], [10, 90]] as const) {
      const s = scoreBattle(SHOWDOWN_FROM_DAY - 1, LAST, 'A', 'A', guess, crowd);
      assert.equal(s.callPoints, scoreCall('A', 'A'));
      assert.equal(s.crowdPoints, scoreCrowd(guess, crowd));
      assert.equal(s.points, s.callPoints + s.crowdPoints);
      assert.equal(s.max, 100);
    }
  });

  it('pays double on the Showdown, call and crowd read alike', () => {
    const s = scoreBattle(SHOWDOWN_FROM_DAY, LAST, 'A', 'A', 60, 60);
    assert.equal(s.callPoints, 80);
    assert.equal(s.crowdPoints, 120);
    assert.equal(s.points, 200);
    assert.equal(s.max, 200);
  });

  it('pays a wrong call nothing for the call but still pays the read, doubled', () => {
    const s = scoreBattle(SHOWDOWN_FROM_DAY, LAST, 'B', 'A', 60, 60);
    assert.equal(s.callPoints, 0);
    assert.equal(s.crowdPoints, 120);
  });

  it('pays a draw to everyone, as before', () => {
    assert.equal(scoreBattle(SHOWDOWN_FROM_DAY, LAST, 'B', 'draw', 50, 50).callPoints, 80);
  });

  it('never exceeds the battle maximum, and the day sums to the day maximum', () => {
    for (const day of [SHOWDOWN_FROM_DAY - 1, SHOWDOWN_FROM_DAY]) {
      let total = 0;
      for (let i = 0; i < BATTLES_PER_DAY; i++) {
        const s = scoreBattle(day, i, 'A', 'A', 50, 50);
        assert.ok(s.points <= s.max);
        total += s.points;
      }
      assert.equal(total, maxTotalFor(day));
    }
  });
});
