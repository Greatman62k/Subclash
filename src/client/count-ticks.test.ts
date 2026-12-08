import { describe, it } from 'node:test';
import assert from 'node:assert';
import { MAX_TICKS, tickFrequency, tickIndex, ticksFor } from './count-ticks.js';

describe('ticksFor', () => {
  it('is one per point for small numbers and capped for big ones', () => {
    assert.strictEqual(ticksFor(0), 0);
    assert.strictEqual(ticksFor(3), 3);
    assert.strictEqual(ticksFor(40), MAX_TICKS);
    assert.strictEqual(ticksFor(300), MAX_TICKS);
  });

  it('never goes negative or fractional', () => {
    assert.strictEqual(ticksFor(-5), 0);
    assert.strictEqual(ticksFor(2.9), 2);
  });
});

describe('tickIndex', () => {
  it('is 0 before the count starts and at the target equals the last tick', () => {
    assert.strictEqual(tickIndex(0, 40), 0);
    assert.strictEqual(tickIndex(40, 40), MAX_TICKS);
  });

  it('makes no ticks for a score of zero', () => {
    assert.strictEqual(tickIndex(0, 0), 0);
    assert.strictEqual(tickIndex(5, 0), 0);
  });

  it('only ever climbs as the number climbs, one step at a time or more', () => {
    let last = 0;
    for (let v = 0; v <= 87; v++) {
      const next = tickIndex(v, 87);
      assert.ok(next >= last, `went down at ${v}`);
      last = next;
    }
    assert.strictEqual(last, MAX_TICKS);
  });

  it('never passes the cap even if the value overshoots the target', () => {
    assert.strictEqual(tickIndex(500, 40), MAX_TICKS);
  });

  it('ticks once per point on a small target', () => {
    assert.deepStrictEqual([0, 1, 2, 3].map((v) => tickIndex(v, 3)), [0, 1, 2, 3]);
  });
});

describe('tickFrequency', () => {
  it('rises with every tick', () => {
    for (let i = 2; i <= MAX_TICKS; i++) {
      assert.ok(tickFrequency(i) > tickFrequency(i - 1), `tick ${i} not above ${i - 1}`);
    }
  });

  it('starts at G4 and ends within the octave and a half above it', () => {
    assert.ok(Math.abs(tickFrequency(1) - 392) < 0.001);
    assert.ok(tickFrequency(MAX_TICKS) < 392 * 3);
  });

  it('clamps an index outside the range', () => {
    assert.strictEqual(tickFrequency(0), tickFrequency(1));
    assert.strictEqual(tickFrequency(99), tickFrequency(MAX_TICKS));
  });
});
