import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  INTERACTION_DONE,
  INTERACTION_LEASE_MS,
  isCompletedInteractionClaim,
  interactionCompletionValue,
  isCompletionForComment,
  isStaleInteractionClaim,
  commentIdFromMarker,
} from './claim-utils.js';

describe('interaction claim recovery', () => {
  it('recognizes completed markers without treating them as pending', () => {
    assert.strictEqual(isCompletedInteractionClaim(INTERACTION_DONE), true);
    assert.strictEqual(isCompletedInteractionClaim('done'), true);
    assert.strictEqual(isCompletedInteractionClaim('pending:1000:token'), false);
  });

  it('lets a fresh lease remain owned and reclaims an expired lease', () => {
    const now = 1_000_000;
    assert.strictEqual(isStaleInteractionClaim(`pending:${now}:token`, now), false);
    assert.strictEqual(
      isStaleInteractionClaim(`pending:${now}:token`, now + INTERACTION_LEASE_MS - 1),
      false
    );
    assert.strictEqual(
      isStaleInteractionClaim(`pending:${now}:token`, now + INTERACTION_LEASE_MS),
      true
    );
  });

  it('treats legacy pre-submit markers as recoverable and ignores malformed values', () => {
    assert.strictEqual(isStaleInteractionClaim('1'), true);
    assert.strictEqual(isStaleInteractionClaim('not-a-claim'), false);
    assert.strictEqual(isStaleInteractionClaim('pending:nope:token', Number.MAX_SAFE_INTEGER), false);
    assert.strictEqual(isStaleInteractionClaim(undefined), false);
  });
});


describe('comment-bound interaction completion markers', () => {
  it('stores the exact Reddit comment id in the completion marker', () => {
    assert.strictEqual(interactionCompletionValue('t1_abc123'), 'done:v3:t1_abc123');
    assert.strictEqual(isCompletedInteractionClaim(interactionCompletionValue('t1_abc123')), true);
  });

  it('only releases the marker for the comment that owns it', () => {
    assert.strictEqual(isCompletionForComment('done:v3:t1_old', 't1_old', 100), true);
    assert.strictEqual(isCompletionForComment('done:v3:t1_new', 't1_old', 100), false);
  });

  it('supports legacy markers and only releases a matching pending lease', () => {
    assert.strictEqual(isCompletionForComment('done:v2', 't1_old', 100), true);
    assert.strictEqual(isCompletionForComment('done', 't1_old', 100), true);
    assert.strictEqual(isCompletionForComment('pending:90:token', 't1_old', 100), true);
    assert.strictEqual(isCompletionForComment('pending:110:token', 't1_old', 100), false);
  });
});

describe('commentIdFromMarker', () => {
  it('reads the comment a completed marker is bound to', () => {
    assert.strictEqual(commentIdFromMarker(interactionCompletionValue('t1_abc')), 't1_abc');
  });
  it('is null for markers with no comment id', () => {
    assert.strictEqual(commentIdFromMarker(INTERACTION_DONE), null);
    assert.strictEqual(commentIdFromMarker('done'), null);
    assert.strictEqual(commentIdFromMarker('done:v3:'), null);
    assert.strictEqual(commentIdFromMarker('pending:123:x'), null);
    assert.strictEqual(commentIdFromMarker(undefined), null);
  });
});
