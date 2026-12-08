import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  PITCH_LORE,
  closestInSize,
  BLOWOUT_RATIO,
  easiestFirst,
  isBlowout,
  orderForDay,
} from './pairing.js';

const sub = (name: string, subscribers: number | null) => ({
  name,
  subscribers,
});

describe('closestInSize', () => {
  it('pairs the two communities closest in size', () => {
    const pair = closestInSize([
      sub('huge', 30_000_000),
      sub('small', 40_000),
      sub('tiny', 1_000),
      sub('mid', 52_000),
    ]);
    assert.deepStrictEqual(pair?.map((s) => s.name).sort(), ['mid', 'small']);
  });

  it('compares on a log scale, so ratios matter and not raw gaps', () => {
    // 10k vs 20k is a 2x gap. 1.0M vs 1.05M is a 1.05x gap despite being 50k apart.
    const pair = closestInSize([
      sub('a', 10_000),
      sub('b', 20_000),
      sub('c', 1_000_000),
      sub('d', 1_050_000),
    ]);
    assert.deepStrictEqual(pair?.map((s) => s.name).sort(), ['c', 'd']);
  });

  it('ignores communities with no known member count', () => {
    const pair = closestInSize([
      sub('x', null),
      sub('y', 5_000),
      sub('z', 9_000),
      sub('w', 0),
    ]);
    assert.deepStrictEqual(pair?.map((s) => s.name).sort(), ['y', 'z']);
  });

  it('returns null when fewer than two can be compared', () => {
    assert.strictEqual(closestInSize([]), null);
    assert.strictEqual(closestInSize([sub('only', 100)]), null);
    assert.strictEqual(closestInSize([sub('a', null), sub('b', 100)]), null);
  });

  it('breaks exact ties toward the earlier community in the input', () => {
    const pair = closestInSize([
      sub('p', 100),
      sub('q', 200),
      sub('r', 1000),
      sub('s', 2000),
    ]);
    assert.deepStrictEqual(pair?.map((s) => s.name).sort(), ['p', 'q']);
  });

  it('does not change its input', () => {
    const input = [sub('b', 200), sub('a', 100)];
    closestInSize(input);
    assert.deepStrictEqual(
      input.map((s) => s.name),
      ['b', 'a']
    );
  });
});

describe('orderForDay', () => {
  it('flips the sides on alternate days so the smaller one is not always A', () => {
    const pair: [string, string] = ['small', 'big'];
    assert.deepStrictEqual(orderForDay(pair, 0), ['small', 'big']);
    assert.deepStrictEqual(orderForDay(pair, 1), ['big', 'small']);
    assert.deepStrictEqual(orderForDay(pair, 2), ['small', 'big']);
  });

  it('copes with days before launch', () => {
    assert.strictEqual(orderForDay(['a', 'b'], -1)[0], 'b');
  });
});

describe('pitch lore', () => {
  it('carries no number', () => {
    assert.ok(!/\d/.test(PITCH_LORE));
  });
});

describe('easiestFirst', () => {
  it('puts the widest gap first and the narrowest last', () => {
    const ordered = easiestFirst([
      { id: 'close', statA: 100, statB: 110 },
      { id: 'blowout', statA: 10_000, statB: 50 },
      { id: 'medium', statA: 400, statB: 100 },
    ]);
    assert.deepStrictEqual(
      ordered.map((b) => b.id),
      ['blowout', 'medium', 'close']
    );
  });

  it('is the same whichever side is bigger', () => {
    const ordered = easiestFirst([
      { id: 'a-big', statA: 1000, statB: 500 },
      { id: 'b-big', statA: 500, statB: 4000 },
    ]);
    assert.deepStrictEqual(
      ordered.map((b) => b.id),
      ['b-big', 'a-big']
    );
  });

  it('keeps incoming order for ties and survives zeros', () => {
    const ordered = easiestFirst([
      { id: 'x', statA: 0, statB: 0 },
      { id: 'y', statA: 0, statB: 0 },
    ]);
    assert.deepStrictEqual(
      ordered.map((b) => b.id),
      ['x', 'y']
    );
  });
});

describe('isBlowout', () => {
  it('flags a lead of the blowout ratio or more, from either side', () => {
    assert.strictEqual(isBlowout({ statA: 1000, statB: 100 }), true);
    assert.strictEqual(
      isBlowout({ statA: 100, statB: 100 * BLOWOUT_RATIO }),
      true
    );
    assert.strictEqual(isBlowout({ statA: 999, statB: 100 }), false);
    assert.strictEqual(isBlowout({ statA: 100, statB: 100 }), false);
    assert.strictEqual(isBlowout({ statA: -1000, statB: -10 }), false);
    assert.strictEqual(isBlowout({ statA: -1000, statB: 100 }), false);
  });
});
