import { describe, it } from 'node:test';
import assert from 'node:assert';
import { bullseyeBand, detentBetween } from './detents';

describe('detentBetween', () => {
  it('ticks on arriving at or passing a multiple of 10', () => {
    assert.strictEqual(detentBetween(52, 60), 'step');
    assert.strictEqual(detentBetween(61, 59), 'step');
    assert.strictEqual(detentBetween(61, 70), 'step');
  });

  it('is silent between notches and when leaving one', () => {
    assert.strictEqual(detentBetween(61, 69), null);
    assert.strictEqual(detentBetween(60, 61), null);
    assert.strictEqual(detentBetween(60, 51), null);
    assert.strictEqual(detentBetween(70, 70), null);
  });

  it('gives the centre its own, firmer tick', () => {
    assert.strictEqual(detentBetween(49, 50), 'center');
    assert.strictEqual(detentBetween(51, 50), 'center');
    assert.strictEqual(detentBetween(48, 53), 'center');
    assert.strictEqual(detentBetween(53, 47), 'center');
  });

  it('ticks once for a fast drag over several notches, and lets the centre win', () => {
    assert.strictEqual(detentBetween(5, 38), 'step');
    assert.strictEqual(detentBetween(5, 95), 'center');
    assert.strictEqual(detentBetween(55, 95), 'step');
  });

  it('handles the ends of the slider', () => {
    assert.strictEqual(detentBetween(3, 0), 'step'); // arriving at the end stop ticks
    assert.strictEqual(detentBetween(0, 10), 'step');
    assert.strictEqual(detentBetween(98, 100), 'step');
    assert.strictEqual(detentBetween(100, 99), null);
  });

  it('ignores a value that is not a number', () => {
    assert.strictEqual(detentBetween(Number.NaN, 50), null);
  });
});

describe('bullseyeBand', () => {
  it('spans the guess plus and minus the reach', () => {
    assert.deepStrictEqual(bullseyeBand(62, 5), { low: 57, high: 67 });
  });

  it('stays on the slider at either end', () => {
    assert.deepStrictEqual(bullseyeBand(2, 5), { low: 0, high: 7 });
    assert.deepStrictEqual(bullseyeBand(99, 5), { low: 94, high: 100 });
  });
});
