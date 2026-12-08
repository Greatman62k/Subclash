import { describe, it } from 'node:test';
import assert from 'node:assert';
import { PAIRINGS } from './pairings.js';
import { SUGGESTED_COMMUNITIES, suggestCommunities } from '../shared/communities.js';

describe('suggestCommunities', () => {
  const pool = ['cats', 'Catholicism', 'dogs', 'AskReddit', 'tifu'];

  it('offers nothing for an empty query', () => {
    assert.deepStrictEqual(suggestCommunities('', pool), []);
    assert.deepStrictEqual(suggestCommunities('  r/', pool), []);
  });

  it('puts prefix matches before names that merely contain the text', () => {
    assert.deepStrictEqual(suggestCommunities('cat', pool), ['cats', 'Catholicism']);
    assert.deepStrictEqual(suggestCommunities('ask', ['reddit_ask', 'AskReddit']), ['AskReddit', 'reddit_ask']);
  });

  it('ignores case and a leading r/', () => {
    assert.deepStrictEqual(suggestCommunities('r/DOG', pool), ['dogs']);
  });

  it('stops offering once the name is typed in full', () => {
    assert.deepStrictEqual(suggestCommunities('cats', pool), []);
  });

  it('never suggests the community chosen in the other field', () => {
    assert.deepStrictEqual(suggestCommunities('cat', pool, 'cats'), ['Catholicism']);
  });

  it('respects the limit and drops duplicates', () => {
    assert.strictEqual(suggestCommunities('a', SUGGESTED_COMMUNITIES, '', 3).length, 3);
    assert.deepStrictEqual(suggestCommunities('cat', ['cats', 'CATS']), ['cats']);
  });
});

describe('SUGGESTED_COMMUNITIES', () => {
  it('stays in step with the curated pairings', () => {
    const names = new Set(PAIRINGS.flatMap((p) => [p.a, p.b]).map((n) => n.toLowerCase()));
    assert.deepStrictEqual(new Set(SUGGESTED_COMMUNITIES.map((n) => n.toLowerCase())), names);
  });
});
