import { describe, it } from 'node:test';
import assert from 'node:assert';
import { resolvePairing } from './core/reddit-data.js';
import type { Fighter } from './core/reddit-data.js';

const fighter = (name: string, subscribers: number): Fighter => ({
  name,
  id: `t5_${name}`,
  subscribers,
  window: 'week',
  // Best score 1000, and 500 comments across the ten posts.
  posts: Array.from({ length: 10 }, (_, i) => ({ score: i === 0 ? 1000 : 10, comments: 50, title: `Post ${i} of ${name}` })),
  top: {
    title: `Top post of ${name}`,
    score: 1000,
    comments: 50,
    url: `https://www.reddit.com/r/${name}/comments/abc/x/`,
  },
});

const loader = async (name: string): Promise<Fighter | null> =>
  fighter(name, name === 'alpha' ? 1_000_000 : 900_000);

describe('third-party post titles', () => {
  it('are kept for curated rivalries', async () => {
    const battle = await resolvePairing(
      { a: 'alpha', b: 'beta', metric: 'size', seed: 50, lore: 'x' },
      undefined,
      loader
    );
    assert.ok(battle);
    assert.strictEqual(battle.kind, 'rivalry');
    assert.ok(battle.topA && battle.topB);
  });

  it('are never shown for community pitches', async () => {
    const battle = await resolvePairing(
      { a: 'alpha', b: 'beta', metric: 'size', seed: 50 },
      'some_user',
      loader
    );
    assert.ok(battle);
    assert.strictEqual(battle.kind, 'pitch');
    assert.strictEqual(battle.topA, null);
    assert.strictEqual(battle.topB, null);
  });
});
