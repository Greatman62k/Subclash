import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { battleRecapLine } from './recap-line';

const base = { a: 'cats', b: 'dogs', unit: 'average comments per eligible top post' };

describe('battleRecapLine', () => {
  it('puts the winner first and keeps the old wording when higher wins', () => {
    assert.strictEqual(
      battleRecapLine({ ...base, metric: 'avgComments:month:more', statA: 340, statB: 120 }, 'A'),
      '**r/cats** beat r/dogs: 340 vs 120 average comments per eligible top post.'
    );
    assert.strictEqual(
      battleRecapLine({ ...base, metric: 'avgComments:month:more', statA: 120, statB: 340 }, 'B'),
      '**r/dogs** beat r/cats: 340 vs 120 average comments per eligible top post.'
    );
  });

  it('says that lower wins, so the winner reads as the smaller number', () => {
    assert.strictEqual(
      battleRecapLine({ ...base, metric: 'avgComments:month:fewer', statA: 120, statB: 340 }, 'A'),
      '**r/cats** beat r/dogs: 120 vs 340 average comments per eligible top post (lower wins).'
    );
  });

  it('does not add the note for the original metrics', () => {
    assert.doesNotMatch(battleRecapLine({ a: 'cats', b: 'dogs', metric: 'size', statA: 9, statB: 4 }, 'A'), /lower wins/);
  });

  it('tells two numbers apart when they would round alike', () => {
    const line = battleRecapLine({ a: 'cats', b: 'dogs', metric: 'size', statA: 1_240_000, statB: 1_230_000, unit: 'members' }, 'A');
    assert.strictEqual(line, '**r/cats** beat r/dogs: 1.24M vs 1.23M members.');
    const days = battleRecapLine({ a: 'cats', b: 'dogs', metric: 'communityAge:week:more', statA: 3012, statB: 3041, unit: 'days' }, 'B');
    assert.strictEqual(days, '**r/dogs** beat r/cats: 3.04k vs 3.01k days.');
  });

  it('still reads a draw from a post stored before ties were dropped', () => {
    assert.strictEqual(
      battleRecapLine({ a: 'cats', b: 'dogs', metric: 'size', statA: 5, statB: 5, unit: 'members' }, 'draw'),
      'r/cats and r/dogs tied on members.'
    );
  });
});
