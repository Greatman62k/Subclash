import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  pitchCommentDeletedKey, pitchCommentTargetKey, pitchSourceCommentKey, pitchSourcePostKey, pitchTargetsKey, postDeletedKey,
} from './core/hive/keys.js';
import { PitchSourceRemovedError, linkPitchToSource } from './core/post/pitch-link.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const SOURCE = 't3_source';

describe('linkPitchToSource with many pitches from one source post', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('links 200 derived posts at once', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 200 }, (_, i) => linkPitchToSource(`t3_d${i}`, SOURCE, `t1_c${i}`))
    );
    assert.equal(results.filter((r) => r.status === 'rejected').length, 0);
    const targets = fake.ops.hGetAll(pitchTargetsKey(SOURCE));
    assert.equal(Object.keys(targets).length, 200);
    assert.equal(targets['t1_c7'], 't3_d7');
    assert.equal(fake.ops.get(pitchCommentTargetKey('t1_c7')), 't3_d7');
    assert.equal(fake.ops.get(pitchSourceCommentKey('t3_d7')), 't1_c7');
    assert.equal(fake.ops.get(pitchSourcePostKey('t3_d7')), SOURCE);
  });

  it('never WATCHes the shared per-source index', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => linkPitchToSource(`t3_d${i}`, SOURCE, `t1_c${i}`)));
    assert.equal(fake.watchedKeys.has(pitchTargetsKey(SOURCE)), false);
  });

  it('still refuses a link once the source post or comment is deleted', async () => {
    fake.ops.set(postDeletedKey(SOURCE), '1');
    await assert.rejects(() => linkPitchToSource('t3_d1', SOURCE, 't1_c1'), PitchSourceRemovedError);
    fake.ops.del(postDeletedKey(SOURCE));
    fake.ops.set(pitchCommentDeletedKey('t1_c2'), '1');
    await assert.rejects(() => linkPitchToSource('t3_d2', SOURCE, 't1_c2'), PitchSourceRemovedError);
    assert.deepEqual(fake.ops.hGetAll(pitchTargetsKey(SOURCE)), {});
  });

  it('does not let a link slip in when the deletion lands during the link', async () => {
    const racing = linkPitchToSource('t3_d9', SOURCE, 't1_c9');
    setTimeout(() => fake.ops.set(postDeletedKey(SOURCE), '1'), 5);
    const outcome = await Promise.allSettled([racing]);
    const linked = fake.ops.get(pitchCommentTargetKey('t1_c9')) !== undefined;
    // Either the link beat the tombstone, or it was refused; never a refusal with a link left behind.
    assert.equal(outcome[0]?.status === 'rejected', !linked);
  });
});
