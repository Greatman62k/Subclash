import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { Window } from '../shared/game.js';
import { resolvePairing, resolveRankedPitch } from './core/reddit-data.js';
import type { Fighter } from './core/reddit-data.js';
import { makeBattle } from './core/reddit-data/battle.js';
import type { CommunityPitch } from './content.js';
import { MAX_RANKED_PITCHES } from './pitch-select.js';
import { isBattleDef } from './core/hive/battle-shape.js';
import { scoreCall } from '../shared/game.js';

const fighter = (name: string, subscribers: number | null, posts: { score: number; comments: number }[]): Fighter => ({
  name,
  id: undefined,
  subscribers,
  window: 'week',
  posts: posts.map((post, i) => ({ ...post, title: `Post ${i}` })),
  top: null,
});

const ten = (score: number, comments: number) => Array.from({ length: 10 }, () => ({ score, comments }));

const table = (...fighters: Fighter[]) => {
  const reads: string[] = [];
  const loader = async (name: string, _window?: Window): Promise<Fighter | null> => {
    reads.push(name);
    return fighters.find((f) => f.name === name) ?? null;
  };
  return { loader, reads };
};

const pitch = (a: string, b: string, metric: string, id: string): CommunityPitch => ({
  a,
  b,
  metric,
  author: `author_${id}`,
  commentId: `t1_${id}`,
  sourcePostId: 't3_src',
});

describe('a new battle never ends without a winner', () => {
  it('returns null for equal numbers', () => {
    const matchup = { a: 'cats', b: 'dogs', metric: 'size', seed: 50 };
    assert.strictEqual(makeBattle(fighter('cats', 500, []), fighter('dogs', 500, []), matchup), null);
  });

  it('returns null for 0 to 0, including a quiet "fewer" pitch', () => {
    const quiet = ten(0, 0);
    const matchup = { a: 'cats', b: 'dogs', metric: 'totalComments:week:fewer', seed: 50 };
    assert.strictEqual(makeBattle(fighter('cats', 5, quiet), fighter('dogs', 5, quiet), matchup), null);
    const topScore = { a: 'cats', b: 'dogs', metric: 'topScore', seed: 50 };
    assert.strictEqual(makeBattle(fighter('cats', 5, quiet), fighter('dogs', 5, quiet), topScore), null);
  });

  it('a pitch that ties is dropped, not paid as a draw', async () => {
    const { loader } = table(fighter('cats', 700, ten(5, 5)), fighter('dogs', 700, ten(5, 5)));
    const battle = await resolvePairing({ a: 'cats', b: 'dogs', metric: 'size', seed: 50 }, 'someone', loader);
    assert.strictEqual(battle, null);
  });

  it('a one-point gap is still a battle, and carries its winner', () => {
    const battle = makeBattle(
      fighter('cats', 501, []),
      fighter('dogs', 500, []),
      { a: 'cats', b: 'dogs', metric: 'size', seed: 50 }
    );
    assert.strictEqual(battle?.winner, 'A');
  });

  it('an old stored draw still reads, and still pays every pick', () => {
    const stored = {
      a: 'cats', b: 'dogs', metric: 'size', seed: 50, statA: 500, statB: 500,
      topA: null, topB: null, winner: 'draw',
    };
    assert.strictEqual(isBattleDef(stored), true);
    assert.strictEqual(scoreCall('A', 'draw'), scoreCall('B', 'draw'));
    assert.ok(scoreCall('A', 'draw') > 0);
  });
});

describe('resolveRankedPitch', () => {
  const real = [
    fighter('cats', 900, ten(5, 5)),
    fighter('dogs', 400, ten(5, 5)),
    fighter('tieone', 700, ten(5, 5)),
    fighter('tietwo', 700, ten(5, 5)),
  ];

  it('takes the first pitch that resolves and does not read further', async () => {
    const { loader, reads } = table(...real);
    const result = await resolveRankedPitch(
      [pitch('cats', 'dogs', 'size', 'one'), pitch('tieone', 'tietwo', 'size', 'two')],
      loader
    );
    assert.strictEqual(result.attempts, 1);
    assert.strictEqual(result.battle?.pitchCommentId, 't1_one');
    assert.strictEqual(result.battle?.author, 'author_one');
    assert.strictEqual(result.battle?.kind, 'pitch');
    assert.strictEqual(result.battle?.topA, null);
    assert.deepStrictEqual(reads.sort(), ['cats', 'dogs']);
  });

  it('falls through a tie, an unreadable community and a quiet window to the next pitch', async () => {
    const { loader } = table(...real, fighter('hush', 10, []));
    const result = await resolveRankedPitch(
      [
        pitch('tieone', 'tietwo', 'size', 'tie'),
        pitch('cats', 'ghost', 'size', 'gone'),
        pitch('cats', 'hush', 'topScore', 'quiet'),
        pitch('cats', 'dogs', 'size', 'good'),
      ],
      loader,
      4
    );
    assert.strictEqual(result.attempts, 4);
    assert.strictEqual(result.battle?.pitchCommentId, 't1_good');
  });

  it('gives up after the attempt cap, whatever follows in the list', async () => {
    const { loader } = table(...real);
    const bad = Array.from({ length: MAX_RANKED_PITCHES }, (_, i) => pitch('tieone', 'tietwo', 'size', `bad${i}`));
    const result = await resolveRankedPitch([...bad, pitch('cats', 'dogs', 'size', 'late')], loader);
    assert.strictEqual(result.battle, null);
    assert.strictEqual(result.attempts, MAX_RANKED_PITCHES);
  });

  it('an empty list is no pitch and no attempts', async () => {
    const { loader } = table(...real);
    assert.deepStrictEqual(await resolveRankedPitch([], loader), { battle: null, attempts: 0 });
  });

  it('keeps the metric the pitch asked for: no fallback to top score', async () => {
    // "fewer" needs 8 posts. With 3 posts each the numbers are missing, and a
    // pitch must be dropped rather than quietly judged on something else.
    const { loader } = table(fighter('cats', 9, ten(1, 1).slice(0, 3)), fighter('dogs', 9, ten(1, 2).slice(0, 3)));
    const result = await resolveRankedPitch([pitch('cats', 'dogs', 'avgComments:week:fewer', 'thin')], loader);
    assert.strictEqual(result.battle, null);
  });
});
