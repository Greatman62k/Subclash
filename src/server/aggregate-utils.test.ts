import { describe, it } from 'node:test';
import assert from 'node:assert';
import { aggregateFromPlays } from './aggregate-utils.js';

describe('aggregateFromPlays', () => {
  it('rebuilds player and per-battle side totals from stored plays', () => {
    const counts = aggregateFromPlays([
      JSON.stringify({ picks: [
        { side: 'A', guessA: 60 }, { side: 'B', guessA: 40 }, { side: 'A', guessA: 51 },
      ], streak: 3 }),
      JSON.stringify({ picks: [
        { side: 'B', guessA: 40 }, { side: 'B', guessA: 45 }, { side: 'A', guessA: 49 },
      ], streak: 1 }),
    ]);
    assert.deepStrictEqual(counts, { n: 2, a0: 1, b0: 1, a1: 0, b1: 2, a2: 2, b2: 0 });
  });

  it('ignores malformed or incomplete legacy records instead of guessing', () => {
    const counts = aggregateFromPlays([
      'not-json',
      JSON.stringify({ picks: [{ side: 'A', guessA: 50 }], streak: 1 }),
      JSON.stringify({ picks: [
        { side: 'A', guessA: 50 }, { side: 'B', guessA: 101 }, { side: 'A', guessA: 50 },
      ], streak: 1 }),
    ]);
    assert.deepStrictEqual(counts, { n: 0, a0: 0, b0: 0, a1: 0, b1: 0, a2: 0, b2: 0 });
  });
});
