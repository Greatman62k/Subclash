import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commentRemovalFromEvent, derivedPostIdsFromIndex, editionUserKeys, postIdFromRemovalEvent } from './privacy-utils.js';

describe('documented Devvit deletion payloads', () => {
  it('reads the top-level PostDelete postId', () => {
    assert.deepEqual(postIdFromRemovalEvent({ type: 'PostDelete', postId: 't3_abc123' }), 't3_abc123');
  });

  it('reads AutoModeratorFilterPost post.id', () => {
    assert.deepEqual(postIdFromRemovalEvent({ type: 'AutomoderatorFilterPost', post: { id: 't3_def456' } }), 't3_def456');
  });

  it('reads top-level CommentDelete identifiers', () => {
    assert.deepEqual(
      commentRemovalFromEvent({ type: 'CommentDelete', commentId: 't1_abc123', postId: 't3_def456', parentId: 't3_def456' }),
      { commentId: 't1_abc123', postId: 't3_def456' },
    );
  });

  it('reads AutoModeratorFilterComment nested comment identifiers', () => {
    assert.deepEqual(
      commentRemovalFromEvent({ type: 'AutomoderatorFilterComment', comment: { id: 't1_abc123', postId: 't3_def456' }, author: 't2_user' }),
      { commentId: 't1_abc123', postId: 't3_def456' },
    );
  });

  it('rejects missing, malformed, and unrelated payloads', () => {
    assert.equal(postIdFromRemovalEvent({ postId: 't1_nope' }), null);
    assert.equal(commentRemovalFromEvent({ commentId: 't1_abc' }), null);
    assert.equal(commentRemovalFromEvent(null), null);
  });
});


describe('pitch-derived edition index', () => {
  it('keeps only unique valid post fullnames', () => {
    assert.deepEqual(
      derivedPostIdsFromIndex({
        't1_pitch1': 't3_child1',
        't1_pitch2': 't3_child1',
        't1_pitch3': 't1_notapost',
        't1_pitch4': 'not-a-fullname',
      }),
      ['t3_child1'],
    );
  });
});

describe('deleting an edition', () => {
  const testStreakKey = (postId: string, username: string) => `test:post:${postId}:user:${username}:streak`;

  it('only purges per-edition player keys', () => {
    assert.deepEqual(editionUserKeys('t3_a', ['alice', 'bob'], testStreakKey), [
      'test:post:t3_a:user:alice:streak',
      'test:post:t3_a:user:bob:streak',
    ]);
  });

  it('never targets a player\'s all-time best or cross-edition streak', () => {
    const keys = editionUserKeys('t3_a', ['alice'], testStreakKey);
    assert.ok(!keys.includes('user:alice:best'));
    assert.ok(!keys.includes('user:alice:streak'));
  });
});
