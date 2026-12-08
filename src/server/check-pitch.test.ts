import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { Window } from '../shared/game.js';
import { checkPitch } from './core/reddit-data/check-pitch.js';
import type { Fighter } from './core/reddit-data/fighter.js';

// `posts` is replaced, not intersected with `Fighter['posts']`: the helper fills in a title.
type TestPost = { score: number; comments: number; title?: string; ageDays?: number };

const fighter = (
  name: string,
  extra: Omit<Partial<Fighter>, 'posts'> & { posts?: TestPost[] } = {}
): Fighter => ({
  name,
  id: undefined,
  subscribers: 1000,
  window: 'week',
  top: null,
  ...extra,
  posts: (extra.posts ?? []).map((post, i) => ({ title: `Post ${i}`, ...post })),
});

const loaderFor = (...fighters: Fighter[]) =>
  async (name: string, _window?: Window): Promise<Fighter | null> => fighters.find((f) => f.name === name) ?? null;

const ten = (score: number, comments: number) => Array.from({ length: 10 }, () => ({ score, comments }));

describe('checkPitch', () => {
  it('passes when the two numbers differ', async () => {
    const loader = loaderFor(fighter('quokkas', { subscribers: 900 }), fighter('wombats', { subscribers: 700 }));
    assert.strictEqual(await checkPitch({ a: 'quokkas', b: 'wombats', metric: 'size' }, loader), 'ok');
  });

  it('says tie when both numbers are equal, since a tie is never built into a battle', async () => {
    const loader = loaderFor(fighter('quokkas', { subscribers: 700 }), fighter('wombats', { subscribers: 700 }));
    assert.strictEqual(await checkPitch({ a: 'quokkas', b: 'wombats', metric: 'size' }, loader), 'tie');
  });

  it('says tie for 0 to 0 on a word count', async () => {
    const loader = loaderFor(fighter('quokkas', { posts: ten(5, 5) }), fighter('wombats', { posts: ten(9, 9) }));
    assert.strictEqual(await checkPitch({ a: 'quokkas', b: 'wombats', metric: 'wordCount:week:more:pizza' }, loader), 'tie');
  });

  it('says tie for post ages that both round to 0.0 days', async () => {
    const posts = Array.from({ length: 10 }, () => ({ score: 5, comments: 5, ageDays: 0 }));
    const loader = loaderFor(fighter('quokkas', { posts }), fighter('wombats', { posts }));
    assert.strictEqual(await checkPitch({ a: 'quokkas', b: 'wombats', metric: 'newestPost:hour:more' }, loader), 'tie');
  });

  it('does not call it a tie when the stat is only missing', async () => {
    const loader = loaderFor(fighter('quokkas', { posts: [] }), fighter('wombats', { posts: ten(1, 1) }));
    assert.strictEqual(await checkPitch({ a: 'quokkas', b: 'wombats', metric: 'avgComments:week:more' }, loader), 'quiet');
  });

  it('is unreadable when a community cannot be read', async () => {
    const loader = loaderFor(fighter('quokkas'));
    assert.strictEqual(await checkPitch({ a: 'quokkas', b: 'wombats', metric: 'size' }, loader), 'unreadable');
  });
});
