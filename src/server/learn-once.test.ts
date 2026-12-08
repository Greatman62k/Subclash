import { describe, it } from 'node:test';
import assert from 'node:assert';
import { learnOnce, pitchesToLearn } from './communities-utils.js';
import type { LearnStore } from './communities-utils.js';

const keys = { learned: 'learned', counted: 'counted' };

const fakeStore = (opts: { failIncrementOn?: string } = {}) => {
  const hash = new Map<string, string>();
  const scores = new Map<string, number>();
  const calls: string[] = [];
  const store: LearnStore = {
    hSetNX: async (_key, field, value) => {
      if (hash.has(field)) return 0;
      hash.set(field, value);
      return 1;
    },
    hDel: async (_key, fields) => {
      for (const field of fields) hash.delete(field);
      return fields.length;
    },
    expire: async () => {
      calls.push('expire');
    },
    zIncrBy: async (_key, member, value) => {
      if (member === opts.failIncrementOn) throw new Error('redis down');
      scores.set(member, (scores.get(member) ?? 0) + value);
      return scores.get(member) ?? 0;
    },
    zRemRangeByRank: async (_key, start, stop) => {
      calls.push(`trim ${start} ${stop}`);
      return 0;
    },
  };
  return { store, hash, scores, calls };
};

describe('learnOnce', () => {
  it('counts both communities of a pitch', async () => {
    const { store, scores } = fakeStore();
    assert.strictEqual(await learnOnce(store, keys, 't1_a', ['cats', 'dogs'], 300, 100), true);
    assert.deepStrictEqual([...scores], [['cats', 1], ['dogs', 1]]);
  });

  it('counts a comment once, however often it is asked', async () => {
    const { store, scores } = fakeStore();
    assert.strictEqual(await learnOnce(store, keys, 't1_a', ['cats', 'dogs'], 300, 100), true);
    assert.strictEqual(await learnOnce(store, keys, 't1_a', ['cats', 'dogs'], 300, 100), false);
    assert.strictEqual(await learnOnce(store, keys, 't1_a', ['cats', 'dogs'], 300, 100), false);
    assert.deepStrictEqual([...scores], [['cats', 1], ['dogs', 1]]);
  });

  it('counts different comments for the same communities separately', async () => {
    const { store, scores } = fakeStore();
    await learnOnce(store, keys, 't1_a', ['cats', 'dogs'], 300, 100);
    await learnOnce(store, keys, 't1_b', ['cats', 'birds'], 300, 100);
    assert.strictEqual(scores.get('cats'), 2);
    assert.strictEqual(scores.get('dogs'), 1);
    assert.strictEqual(scores.get('birds'), 1);
  });

  it('counts a name once even if a pitch lists it twice, and skips names that are not subreddit names', async () => {
    const { store, scores } = fakeStore();
    await learnOnce(store, keys, 't1_a', ['cats', 'Cats', 'not a name'], 300, 100);
    assert.deepStrictEqual([...scores], [['cats', 1]]);
  });

  it('gives the claim back when counting fails, so a retry can count it', async () => {
    const failing = fakeStore({ failIncrementOn: 'dogs' });
    await assert.rejects(() => learnOnce(failing.store, keys, 't1_a', ['cats', 'dogs'], 300, 100), /redis down/);
    assert.strictEqual(failing.hash.has('t1_a'), false);
    const retry = fakeStore();
    assert.strictEqual(await learnOnce(retry.store, keys, 't1_a', ['cats', 'dogs'], 300, 100), true);
  });

  it('trims the list to what is kept and gives the claims an expiry', async () => {
    const { store, calls } = fakeStore();
    await learnOnce(store, keys, 't1_a', ['cats', 'dogs'], 300, 100);
    assert.deepStrictEqual(calls, ['expire', 'trim 0 -301']);
  });
});

describe('pitchesToLearn', () => {
  it('takes only battles built from a pitch, with the comment they came from', () => {
    assert.deepStrictEqual(
      pitchesToLearn([
        { a: 'nba', b: 'soccer', kind: 'rivalry' },
        { a: 'cats', b: 'dogs', kind: 'pitch', pitchCommentId: 't1_a' },
        { a: 'tech', b: 'gaming', kind: 'trending' },
        { a: 'old', b: 'post' },
      ]),
      [{ commentId: 't1_a', names: ['cats', 'dogs'] }]
    );
  });

  it('ignores a pitch battle that has no comment id', () => {
    assert.deepStrictEqual(pitchesToLearn([{ a: 'cats', b: 'dogs', kind: 'pitch' }]), []);
  });
});
