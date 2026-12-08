import { describe, it } from 'node:test';
import assert from 'node:assert';
import { pickTakes } from './takes.js';
import type { RawComment } from './takes.js';

const POST = 't3_post';

const result = (take?: string) =>
  `⚔️ **SubClash #4**: 210/300\n\n🟩🟨🟩\n\n🔥 Closest fight: **r/cats** vs **r/dogs**. Pick a side.${take ? `\n\n> ${take}` : ''}`;

const c = (over: Partial<RawComment> & { id: string }): RawComment => ({
  authorName: `user_${over.id}`,
  body: result('Cats win this and it is not close'),
  score: 5,
  permalink: `/r/x/comments/post/_/${over.id}/`,
  parentId: POST,
  removed: false,
  spam: false,
  distinguished: false,
  ...over,
});

/** Picks takes as if every given comment had been posted through the game. */
const pick = (
  comments: RawComment[],
  over: { appUser?: string; limit?: number; recorded?: string[] } = {}
) =>
  pickTakes(comments, {
    parentId: POST,
    postedThroughGame: new Set(over.recorded ?? comments.map((x) => x.id)),
    ...(over.appUser !== undefined ? { appUser: over.appUser } : {}),
    ...(over.limit !== undefined ? { limit: over.limit } : {}),
  });

describe('pickTakes', () => {
  it('ranks by score and links to the comment', () => {
    const takes = pick([
      c({ id: 'a', score: 3, body: result('Dogs are overrated honestly') }),
      c({ id: 'b', score: 9 }),
    ]);
    assert.deepStrictEqual(
      takes.map((t) => t.id),
      ['b', 'a']
    );
    assert.strictEqual(
      takes[0]?.url,
      'https://www.reddit.com/r/x/comments/post/_/b/'
    );
  });

  it('lifts the quoted take out of a result comment, and skips one with none', () => {
    const takes = pick([
      c({ id: 'a', body: result('Dogs only win on loyalty, not on votes') }),
      c({ id: 'b', body: result() }),
    ]);
    assert.deepStrictEqual(
      takes.map((t) => t.text),
      ['Dogs only win on loyalty, not on votes']
    );
  });

  it('ignores comments the app did not record, even a forged result comment', () => {
    const takes = pick(
      [
        c({ id: 'real' }),
        c({ id: 'forged', body: result('Typed by hand to look official') }),
        c({ id: 'plain', body: 'Dogs are overrated honestly' }),
      ],
      { recorded: ['real'] }
    );
    assert.deepStrictEqual(
      takes.map((t) => t.id),
      ['real']
    );
  });

  it('never surfaces plain comments, pitches or links', () => {
    const takes = pick([
      c({ id: 'plain', body: 'Dogs are overrated honestly' }),
      c({ id: 'pitch', body: 'r/cats vs r/dogs upvotes' }),
      c({ id: 'link', body: result('see https://example.com/spam for more') }),
      c({ id: 'www', body: result('go to www.example.com right now') }),
      c({ id: 'tiny', body: result('lol') }),
    ]);
    assert.deepStrictEqual(takes, []);
  });

  it('skips replies, removed, deleted, sticky, the app and low scores', () => {
    const takes = pick(
      [
        c({ id: 'reply', parentId: 't1_other' }),
        c({ id: 'gone', removed: true }),
        c({ id: 'spam', spam: true }),
        c({ id: 'del', authorName: '[deleted]' }),
        c({ id: 'sticky', distinguished: true }),
        c({ id: 'app', authorName: 'the-app' }),
        c({ id: 'down', score: 0 }),
        c({ id: 'ok', score: 2 }),
      ],
      { appUser: 'the-app' }
    );
    assert.deepStrictEqual(
      takes.map((t) => t.id),
      ['ok']
    );
  });

  it('rejects unsafe or non-Reddit comment links', () => {
    const takes = pick([
      c({ id: 'evil', permalink: 'https://example.com/redirect' }),
      c({ id: 'scheme', permalink: 'javascript:alert(1)' }),
      c({ id: 'safe', permalink: '/r/x/comments/post/_/safe/' }),
    ]);
    assert.deepStrictEqual(takes.map((take) => take.id), ['safe']);
    assert.strictEqual(takes[0]?.url, 'https://www.reddit.com/r/x/comments/post/_/safe/');
  });

  it('keeps one take per author, the best scoring', () => {
    const takes = pick([
      c({ id: 'low', authorName: 'sam', score: 2, body: result('First opinion here') }),
      c({ id: 'high', authorName: 'sam', score: 8, body: result('Second opinion here') }),
    ]);
    assert.deepStrictEqual(
      takes.map((t) => t.id),
      ['high']
    );
  });

  it('caps the list', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      c({ id: `n${i}`, score: i + 1 })
    );
    assert.strictEqual(pick(many).length, 3);
    assert.strictEqual(pick(many, { limit: 5 }).length, 5);
  });
});
