import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleDef } from './content.js';
import { SHOWDOWN_FROM_DAY } from '../shared/game.js';
import { outcomeFor, resultFor } from './routes/game/results.js';

const battle = (a: string, b: string, statA: number, statB: number, seed = 50): BattleDef =>
  ({ a, b, metric: 'topScore', statA, statB, seed, topA: null, topB: null }) as unknown as BattleDef;

describe('outcomeFor', () => {
  it('reports each battle\'s winner, crowd split and player count, in order', () => {
    const battles = [battle('cats', 'dogs', 10, 5), battle('tea', 'coffee', 3, 9), battle('x', 'y', 4, 4)];
    const agg = {
      players: 40,
      battles: [
        { backersA: 30, backersB: 10 },
        { backersA: 10, backersB: 30 },
        { backersA: 20, backersB: 20 },
      ],
    };
    const out = outcomeFor(battles, agg);
    assert.deepEqual(out.map((o) => o.winner), ['A', 'B', 'draw']);
    assert.deepEqual(out.map((o) => o.players), [40, 40, 40]);
    assert.ok(out[0] && out[0].leanA > 50);
    assert.ok(out[1] && out[1].leanA < 50);
    assert.equal(out[2]?.leanA, 50);
  });

  it('holds only aggregate numbers, never a username or a pick', () => {
    const out = outcomeFor([battle('a', 'b', 1, 2)], { players: 1, battles: [{ backersA: 1, backersB: 0 }] });
    assert.deepEqual(Object.keys(out[0] ?? {}).sort(), ['leanA', 'players', 'winner']);
  });

  it('copes with a battle that has no aggregate yet', () => {
    const out = outcomeFor([battle('a', 'b', 1, 2)], { players: 0, battles: [] });
    assert.equal(out[0]?.players, 0);
    assert.equal(out[0]?.winner, 'B');
  });
});

describe('resultFor with the Showdown', () => {
  const battles = [battle('a', 'b', 9, 1), battle('c', 'd', 9, 1), battle('e', 'f', 9, 1)];
  const agg = {
    players: 10,
    battles: [0, 1, 2].map(() => ({ backersA: 5, backersB: 5 })),
  };
  const stored = {
    streak: 1,
    picks: [0, 1, 2].map(() => ({ side: 'A' as const, guessA: 50 })),
  } as unknown as Parameters<typeof resultFor>[2];

  it('scores an earlier day exactly as before, out of 300', () => {
    const r = resultFor(battles, agg, stored, SHOWDOWN_FROM_DAY - 1);
    assert.equal(r.maxTotal, 300);
    assert.deepEqual(r.battles.map((b) => b.max), [100, 100, 100]);
    assert.deepEqual(r.battles.map((b) => b.showdown), [false, false, false]);
  });

  it('doubles the last battle on a Showdown day, out of 400', () => {
    const early = resultFor(battles, agg, stored, SHOWDOWN_FROM_DAY - 1);
    const r = resultFor(battles, agg, stored, SHOWDOWN_FROM_DAY);
    assert.equal(r.maxTotal, 400);
    assert.deepEqual(r.battles.map((b) => b.showdown), [false, false, true]);
    assert.equal(r.battles[2]?.points, (early.battles[2]?.points ?? 0) * 2);
    assert.equal(r.battles[0]?.points, early.battles[0]?.points);
    assert.equal(r.total, r.battles.reduce((s, b) => s + b.points, 0));
    assert.ok(r.total <= r.maxTotal);
  });
});
