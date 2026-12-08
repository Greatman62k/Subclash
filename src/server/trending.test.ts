import { describe, it } from 'node:test';
import assert from 'node:assert';
import { discoverTrending } from './core/reddit-data.js';
import type { Fighter } from './core/reddit-data.js';

// Every community gets its own scores: two equal numbers are a tie, and a tie
// is never built into a battle.
const spread = (name: string): number => [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);

// `best` and `comments` override the generated numbers: the best post's score
// and the comment count on each post (the most-discussed post's count).
const fighter = (
  name: string,
  subscribers: number | null,
  tied = false,
  override: { best?: number; comments?: number } = {}
): Fighter => {
  const best = override.best ?? (tied ? 1000 : 1000 + spread(name));
  const comments = override.comments ?? (tied ? 50 : 50 + (spread(name) % 13));
  return {
    name,
    id: undefined,
    subscribers,
    window: 'week',
    // The best post, and the same comment count on each of the ten posts.
    posts: Array.from({ length: 10 }, (_, i) => ({ score: i === 0 ? best : 10, comments, title: `Post ${i}` })),
    top: {
      title: `Top post of ${name}`,
      score: best,
      comments,
      url: `https://www.reddit.com/r/${name}/comments/abc/x/`,
    },
  };
};

const sizes: Record<string, number | null> = {
  alpha: 1_000_000,
  beta: 950_000,
  gamma: 20_000_000,
  nsfwsub: 990_000,
  nosize: null,
};

const loader = async (name: string): Promise<Fighter | null> =>
  name in sizes ? fighter(name, sizes[name] ?? null) : null;

const posts = (...names: string[]) => async () =>
  names.map((subredditName) => ({ subredditName, nsfw: false }));

describe('front-page trending battle', () => {
  it('pairs the two closest communities and quotes no post titles', async () => {
    const battle = await discoverTrending(3, new Set(), loader, posts('alpha', 'gamma', 'beta'));
    assert.ok(battle);
    assert.strictEqual(battle.kind, 'trending');
    assert.deepStrictEqual([battle.a, battle.b].sort(), ['alpha', 'beta']);
    assert.strictEqual(battle.topA, null);
    assert.strictEqual(battle.topB, null);
  });

  it('skips NSFW posts, repeated communities and excluded ones', async () => {
    const read = async () => [
      { subredditName: 'nsfwsub', nsfw: true },
      { subredditName: 'alpha', nsfw: false },
      { subredditName: 'Alpha', nsfw: false },
      { subredditName: 'gamma', nsfw: false },
      { subredditName: 'beta', nsfw: false },
    ];
    const battle = await discoverTrending(4, new Set(['gamma']), loader, read);
    assert.ok(battle);
    assert.ok(![battle.a, battle.b].includes('nsfwsub'));
    assert.ok(![battle.a, battle.b].includes('gamma'));
  });

  it('returns null when fewer than two communities can be read', async () => {
    assert.strictEqual(await discoverTrending(1, new Set(), loader, posts('alpha', 'unknown')), null);
    assert.strictEqual(await discoverTrending(1, new Set(), loader, posts()), null);
    assert.strictEqual(await discoverTrending(1, new Set(), loader, posts('alpha', 'nosize')), null);
  });

  it('never throws when the front page cannot be read', async () => {
    const boom = async (): Promise<never> => {
      throw new Error('reddit is down');
    };
    assert.strictEqual(await discoverTrending(1, new Set(), loader, boom), null);
  });

  it('builds nothing when the pair ties on the day\'s stat', async () => {
    // Same top score and same comments for both: there is no winner to call.
    const tied = async (name: string): Promise<Fighter | null> =>
      name in sizes ? fighter(name, sizes[name] ?? null, true) : null;
    assert.strictEqual(await discoverTrending(3, new Set(), tied, posts('alpha', 'beta')), null);
  });
});

describe('a tie on one stat does not drop the pair', () => {
  // alpha and beta are the closest pair. They share a stat on one measure and
  // differ on the other, so exactly one of the two stats can pick a winner.
  const tiedOn = (stat: 'topScore' | 'buzz') => async (name: string): Promise<Fighter | null> => {
    if (!(name in sizes)) return null;
    const sep = name === 'alpha' ? 1 : 0;
    return stat === 'topScore'
      ? fighter(name, sizes[name] ?? null, false, { best: 1000, comments: 50 + sep * 5 })
      : fighter(name, sizes[name] ?? null, false, { best: 1000 + sep * 40, comments: 50 });
  };

  it('even day (top score is today\'s stat): a top-score tie falls back to buzz', async () => {
    const battle = await discoverTrending(4, new Set(), tiedOn('topScore'), posts('alpha', 'beta'));
    assert.ok(battle);
    assert.strictEqual(battle.metric, 'buzz');
    assert.strictEqual(battle.kind, 'trending');
    assert.notStrictEqual(battle.statA, battle.statB);
  });

  it('odd day (buzz is today\'s stat): a buzz tie falls back to top score', async () => {
    const battle = await discoverTrending(3, new Set(), tiedOn('buzz'), posts('alpha', 'beta'));
    assert.ok(battle);
    assert.strictEqual(battle.metric, 'topScore');
    assert.notStrictEqual(battle.statA, battle.statB);
  });

  it('keeps the day\'s own stat when it separates the pair', async () => {
    // Differs on both: nothing changes from before.
    const even = await discoverTrending(4, new Set(), loader, posts('alpha', 'beta'));
    const odd = await discoverTrending(3, new Set(), loader, posts('alpha', 'beta'));
    assert.strictEqual(even?.metric, 'topScore');
    assert.strictEqual(odd?.metric, 'buzz');
  });

  it('still drops the pair when both stats tie', async () => {
    const tied = async (name: string): Promise<Fighter | null> =>
      name in sizes ? fighter(name, sizes[name] ?? null, true) : null;
    assert.strictEqual(await discoverTrending(4, new Set(), tied, posts('alpha', 'beta')), null);
    assert.strictEqual(await discoverTrending(3, new Set(), tied, posts('alpha', 'beta')), null);
  });

  it('prefers the other stat over a blowout, but takes a blowout over nothing', async () => {
    // Top score is a 20x blowout; buzz is close. Even day: switch to buzz.
    const blowoutOnScore = async (name: string): Promise<Fighter | null> =>
      name in sizes
        ? fighter(name, sizes[name] ?? null, false, { best: name === 'alpha' ? 2000 : 100, comments: name === 'alpha' ? 55 : 50 })
        : null;
    assert.strictEqual((await discoverTrending(4, new Set(), blowoutOnScore, posts('alpha', 'beta')))?.metric, 'buzz');
    // Top score is the only stat that separates them, and it is a blowout: still built.
    const onlyBlowout = async (name: string): Promise<Fighter | null> =>
      name in sizes
        ? fighter(name, sizes[name] ?? null, false, { best: name === 'alpha' ? 2000 : 100, comments: 50 })
        : null;
    const kept = await discoverTrending(3, new Set(), onlyBlowout, posts('alpha', 'beta'));
    assert.strictEqual(kept?.metric, 'topScore');
  });
});
