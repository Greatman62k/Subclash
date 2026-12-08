import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { Window } from '../shared/game.js';
import { questionOf, unitOf } from '../shared/game.js';
import { resolvePairing } from './core/reddit-data.js';
import type { Fighter } from './core/reddit-data.js';
import { isBattleDef } from './core/hive/battle-shape.js';

const fighter = (name: string, titles: string[]): Fighter => ({
  name,
  id: undefined,
  subscribers: 1000,
  window: 'month',
  posts: titles.map((title) => ({ score: 5, comments: 5, title })),
  top: { title: `Top of ${name}`, score: 5, comments: 5, url: `https://www.reddit.com/r/${name}/` },
});

const loaderFor = (...fighters: Fighter[]) => async (name: string, _window?: Window): Promise<Fighter | null> =>
  fighters.find((f) => f.name === name) ?? null;

const pitch = (metric: string) => ({ a: 'cats', b: 'dogs', metric, seed: 50 });

describe('a word-count battle', () => {
  const cats = fighter('cats', ['Pizza for cats', 'My cat and pizza', 'Hello']);
  const dogs = fighter('dogs', ['Pizza time', 'Walks', 'Walks again']);

  it('counts the word over the full titles and locks the winner, question and unit', async () => {
    const battle = await resolvePairing(pitch('wordCount:month:more:pizza'), 'someone', loaderFor(cats, dogs));
    assert.ok(battle);
    assert.strictEqual(battle.statA, 2);
    assert.strictEqual(battle.statB, 1);
    assert.strictEqual(battle.winner, 'A');
    assert.match(questionOf(battle), /"pizza" more often/);
    assert.match(unitOf(battle), /"pizza"/);
    assert.strictEqual(isBattleDef(battle), true);
  });

  it('"fewer" flips the winner', async () => {
    const eight = (title: string) => Array.from({ length: 8 }, () => title);
    const loud = fighter('cats', eight('pizza pizza'));
    const quiet = fighter('dogs', eight('walks'));
    const battle = await resolvePairing(pitch('wordCount:month:fewer:pizza'), 'someone', loaderFor(loud, quiet));
    assert.strictEqual(battle?.winner, 'B');
  });

  it('a pitched battle shows no titles, only counts', async () => {
    const battle = await resolvePairing(pitch('wordCount:month:more:pizza'), 'someone', loaderFor(cats, dogs));
    assert.strictEqual(battle?.topA, null);
    assert.strictEqual(battle?.topB, null);
    const text = JSON.stringify(battle);
    for (const title of [...cats.posts, ...dogs.posts].map((p) => p.title)) {
      assert.ok(!text.includes(title), title);
    }
  });

  it('a 0 to 0 and an equal count are dropped, not drawn', async () => {
    const nobody = await resolvePairing(pitch('wordCount:month:more:sushi'), 'someone', loaderFor(cats, dogs));
    assert.strictEqual(nobody, null);
    const even = await resolvePairing(
      pitch('wordCount:month:more:pizza'),
      'someone',
      loaderFor(fighter('cats', ['pizza']), fighter('dogs', ['Pizza']))
    );
    assert.strictEqual(even, null);
  });

  it('a quiet community is dropped, never judged on something else', async () => {
    const empty = fighter('dogs', []);
    const battle = await resolvePairing(pitch('wordCount:month:more:pizza'), 'someone', loaderFor(cats, empty));
    assert.strictEqual(battle, null);
  });

  it('reads the window the id names', async () => {
    const windows: (Window | undefined)[] = [];
    const loader = async (name: string, window?: Window): Promise<Fighter | null> => {
      windows.push(window);
      return name === 'cats' ? cats : dogs;
    };
    await resolvePairing(pitch('wordCount:year:more:pizza'), 'someone', loader);
    assert.deepStrictEqual(windows, ['year', 'year']);
  });
});
