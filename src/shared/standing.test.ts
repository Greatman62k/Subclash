import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_PLAYERS_FOR_BEAT, beatFromCounts } from './game.js';

/** Counts for 20 players: scores 100 (x5), 200 (x10), 300 (x5). */
const day: Record<string, number> = { '100': 5, '200': 10, '300': 5 };

describe('beatFromCounts', () => {
  it('counts the players with a strictly lower total, out of the others', () => {
    // A 200 beats the 5 on 100, out of the 19 others.
    const mid = beatFromCounts(day, 200);
    assert.equal(mid?.players, 20);
    assert.equal(mid?.percent, Math.round((100 * 5) / 19));
    assert.equal(mid?.top, false);
  });

  it('does not count ties as beaten, and leaves the player out of their own comparison', () => {
    const low = beatFromCounts(day, 100);
    assert.equal(low?.percent, 0);
  });

  it('calls a total above everyone else the best of the day', () => {
    const top = beatFromCounts({ ...day, '300': 1, '250': 14 }, 300);
    assert.equal(top?.top, true);
    assert.equal(top?.percent, 100);
    // Sharing the top is not "the best".
    assert.equal(beatFromCounts(day, 300)?.top, false);
  });

  it('is nothing until enough players finished the day', () => {
    assert.equal(beatFromCounts({ '100': MIN_PLAYERS_FOR_BEAT - 1 }, 100), null);
    assert.ok(beatFromCounts({ '100': MIN_PLAYERS_FOR_BEAT }, 100));
    assert.equal(beatFromCounts({}, 100), null);
  });

  it('copes with a total missing from the counts and with odd entries', () => {
    const r = beatFromCounts({ ...day, junk: 4, '150': -3, '120': Number.NaN }, 250);
    assert.ok(r);
    assert.equal(r.players, 20);
    assert.equal(r.percent, 75);
  });

  it('never goes outside 0 to 100', () => {
    for (const total of [-5, 0, 150, 400, 9999]) {
      const r = beatFromCounts(day, total);
      assert.ok(r && r.percent >= 0 && r.percent <= 100);
    }
  });
});
