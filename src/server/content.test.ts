import { describe, it } from 'node:test';
import assert from 'node:assert';
import { BATTLES_PER_DAY, METRICS, cleanSubName } from '../shared/game.js';
import { PAIRINGS, candidatesFor, isCurated, publicBattle } from './content.js';
import type { BattleDef } from './content.js';

const key = (a: string, b: string) =>
  [a.toLowerCase(), b.toLowerCase()].sort().join('|');

describe('curated pairings', () => {
  it('only use valid subreddit names and metrics', () => {
    for (const p of PAIRINGS) {
      assert.ok(cleanSubName(p.a), `bad name: ${p.a}`);
      assert.ok(cleanSubName(p.b), `bad name: ${p.b}`);
      assert.ok(METRICS.includes(p.metric), `bad metric: ${p.a} vs ${p.b}`);
      assert.notStrictEqual(p.a.toLowerCase(), p.b.toLowerCase());
    }
  });

  it('have seeds inside 0-100 and no duplicate matchups', () => {
    const seen = new Set<string>();
    for (const p of PAIRINGS) {
      assert.ok(p.seed >= 0 && p.seed <= 100, `bad seed: ${p.a} vs ${p.b}`);
      const k = key(p.a, p.b);
      assert.ok(!seen.has(k), `duplicate pairing: ${p.a} vs ${p.b}`);
      seen.add(k);
    }
  });

  it('have enough variety for at least two weeks without repeats', () => {
    assert.ok(PAIRINGS.length >= BATTLES_PER_DAY * 14);
  });
});

describe('lore', () => {
  it('every rivalry has a short line of context', () => {
    for (const p of PAIRINGS) {
      assert.ok(p.lore.trim().length >= 10, `no lore: ${p.a} vs ${p.b}`);
      assert.ok(p.lore.length <= 100, `lore too long: ${p.a} vs ${p.b}`);
    }
  });

  it('never carries a number, so it cannot hint at a stat', () => {
    for (const p of PAIRINGS) {
      assert.ok(!/\d/.test(p.lore), `digit in lore: ${p.a} vs ${p.b}`);
    }
  });
});

describe('candidatesFor', () => {
  it('lists the whole pool for any day', () => {
    assert.strictEqual(candidatesFor(0).length, PAIRINGS.length);
    assert.strictEqual(candidatesFor(9).length, PAIRINGS.length);
  });

  it('gives each day its own opening slots across two weeks', () => {
    const seen = new Set<string>();
    for (let day = 0; day < 14; day++) {
      for (const p of candidatesFor(day).slice(0, BATTLES_PER_DAY)) {
        const k = key(p.a, p.b);
        assert.ok(!seen.has(k), `repeated on day ${day}: ${p.a} vs ${p.b}`);
        seen.add(k);
      }
    }
  });

  it('copes with days before launch', () => {
    assert.ok(candidatesFor(-3).length > 0);
  });
});

describe('isCurated', () => {
  it('matches a pairing in either order, ignoring case', () => {
    assert.strictEqual(isCurated({ a: 'cats', b: 'dogs' }), true);
    assert.strictEqual(isCurated({ a: 'DOGS', b: 'Cats' }), true);
    assert.strictEqual(isCurated({ a: 'cats', b: 'rust' }), false);
  });
});

describe('publicBattle', () => {
  const def: BattleDef = {
    a: 'cats',
    b: 'dogs',
    metric: 'topScore',
    seed: 55,
    statA: 900,
    statB: 500,
    topA: null,
    topB: null,
  };

  it('never leaks the stats or the seed, which hold the answer', () => {
    const out = publicBattle(def);
    assert.deepStrictEqual(out, { a: 'cats', b: 'dogs', metric: 'topScore' });
    assert.ok(!('statA' in out) && !('seed' in out));
  });

  it('keeps the pitcher credit', () => {
    assert.strictEqual(publicBattle({ ...def, author: 'sam' }).author, 'sam');
  });

  it('shows where a battle came from and its lore, which hold no answer', () => {
    const out = publicBattle({
      ...def,
      kind: 'rivalry',
      lore: 'The oldest argument on the internet.',
    });
    assert.strictEqual(out.kind, 'rivalry');
    assert.strictEqual(out.lore, 'The oldest argument on the internet.');
  });
});
