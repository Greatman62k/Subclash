import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tierOf } from './tier';

describe('tierOf', () => {
  it('keeps the old 80 and 50 lines on a normal battle', () => {
    assert.equal(tierOf(80), 'hi');
    assert.equal(tierOf(79), 'mid');
    assert.equal(tierOf(50), 'mid');
    assert.equal(tierOf(49), 'lo');
  });

  it('judges the Showdown by how well it was played, not by its size', () => {
    assert.equal(tierOf(160, 200), 'hi');
    assert.equal(tierOf(159, 200), 'mid');
    assert.equal(tierOf(100, 200), 'mid');
    assert.equal(tierOf(99, 200), 'lo');
    // 90 is gold on a normal battle but only a middling Showdown.
    assert.equal(tierOf(90, 100), 'hi');
    assert.equal(tierOf(90, 200), 'lo');
  });
});
