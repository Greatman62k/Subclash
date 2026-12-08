import { describe, it } from 'node:test';
import assert from 'node:assert';
import { METRIC_INFO } from '../shared/game.js';
import type { Window } from '../shared/game.js';
import { resolvePairing } from './core/reddit-data.js';
import type { Fighter } from './core/reddit-data.js';

const fighter = (
  name: string,
  subscribers: number,
  posts: { score: number; comments: number }[],
  window: Window = 'week'
): Fighter => ({
  name,
  id: undefined,
  subscribers,
  window,
  posts: posts.map((post, i) => ({ ...post, title: `Post ${i}` })),
  top: posts[0]
    ? { title: `Top of ${name}`, score: posts[0].score, comments: posts[0].comments, url: `https://www.reddit.com/r/${name}/` }
    : null,
});

const ten = (score: number, comments: number) => Array.from({ length: 10 }, () => ({ score, comments }));

/** A loader that records the window it was asked for. */
const recording = (table: Record<string, Fighter>) => {
  const windows: (Window | undefined)[] = [];
  const loader = async (name: string, window?: Window): Promise<Fighter | null> => {
    windows.push(window);
    return table[name] ?? null;
  };
  return { loader, windows };
};

describe('battles judged on a window and a direction', () => {
  it('reads the window the metric names, and locks the question, unit and winner', async () => {
    const { loader, windows } = recording({
      quiet: fighter('quiet', 100, ten(10, 2), 'month'),
      loud: fighter('loud', 100, ten(10, 8), 'month'),
    });
    const battle = await resolvePairing(
      { a: 'quiet', b: 'loud', metric: 'avgComments:month:fewer', seed: 50 },
      'someone',
      loader
    );
    assert.ok(battle);
    assert.deepStrictEqual(windows, ['month', 'month']);
    assert.strictEqual(battle.statA, 2);
    assert.strictEqual(battle.statB, 8);
    // Fewer comments wins, so the quiet side (A) wins even though its number is lower.
    assert.strictEqual(battle.winner, 'A');
    assert.match(battle.question ?? '', /past month.*fewer comments/);
    assert.strictEqual(battle.unit, 'average comments per eligible top post');
    assert.strictEqual(battle.metric, 'avgComments:month:fewer');
  });

  it('"more" on the same numbers picks the other side', async () => {
    const { loader } = recording({
      quiet: fighter('quiet', 100, ten(10, 2), 'week'),
      loud: fighter('loud', 100, ten(10, 8), 'week'),
    });
    const battle = await resolvePairing({ a: 'quiet', b: 'loud', metric: 'avgComments:week:more', seed: 50 }, 'someone', loader);
    assert.strictEqual(battle?.winner, 'B');
  });

  it('refuses a "fewer" pitch when a community has too few posts', async () => {
    const { loader } = recording({
      sparse: fighter('sparse', 100, [{ score: 5, comments: 0 }], 'day'),
      busy: fighter('busy', 100, ten(10, 8), 'day'),
    });
    const battle = await resolvePairing({ a: 'sparse', b: 'busy', metric: 'totalComments:day:fewer', seed: 50 }, 'someone', loader);
    assert.strictEqual(battle, null);
  });

  it('a members battle works for a community with no posts in the window', async () => {
    const { loader } = recording({
      big: fighter('big', 900_000, []),
      small: fighter('small', 40_000, ten(5, 1)),
    });
    const battle = await resolvePairing({ a: 'big', b: 'small', metric: 'members:week:fewer', seed: 50 }, 'someone', loader);
    assert.ok(battle);
    assert.strictEqual(battle.winner, 'B');
    assert.strictEqual(battle.topA, null);
  });

  it('an original id builds exactly as before, with its original question', async () => {
    const { loader, windows } = recording({
      alpha: fighter('alpha', 1_000_000, ten(10, 1)),
      beta: fighter('beta', 900_000, ten(10, 1)),
    });
    const battle = await resolvePairing({ a: 'alpha', b: 'beta', metric: 'size', seed: 50, lore: 'x' }, undefined, loader);
    assert.ok(battle);
    assert.deepStrictEqual(windows, ['week', 'week']);
    assert.strictEqual(battle.winner, 'A');
    assert.strictEqual(battle.question, METRIC_INFO.size.question);
    assert.strictEqual(battle.unit, METRIC_INFO.size.unit);
  });

  it('an unknown metric id builds nothing', async () => {
    const { loader } = recording({
      alpha: fighter('alpha', 1, ten(1, 1)),
      beta: fighter('beta', 1, ten(9, 9)),
    });
    assert.strictEqual(await resolvePairing({ a: 'alpha', b: 'beta', metric: 'avgScore:decade:more', seed: 50 }, 'someone', loader), null);
  });
});
