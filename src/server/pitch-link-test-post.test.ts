import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { pitchCommentTargetKey, pitchTargetsKey } from './core/hive/keys.js';
import { savePostMetadata } from './core/post/metadata.js';
import { linkPitchToSource } from './core/post/pitch-link.js';
import { makeBattles } from './edition-fixtures.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const SOURCE = 't3_source';
const COMMENT = 't1_pitch';

// The battles of an edition built from a community pitch.
const pitched = () => {
  const battles = makeBattles();
  battles[0] = { ...battles[0]!, kind: 'pitch', author: 'pitcher', pitchCommentId: COMMENT, pitchSourcePostId: SOURCE };
  return battles;
};

describe('a moderator test post built from the same pitch as the real edition', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('leaves the real edition as the post the pitch comment points at', async () => {
    await savePostMetadata({ id: 't3_real' }, 4, pitched(), false);
    assert.equal(fake.ops.get(pitchCommentTargetKey(COMMENT)), 't3_real');
    await savePostMetadata({ id: 't3_test' }, 4, pitched(), true);
    // Deleting the pitch comment must still remove the real edition built from it.
    assert.equal(fake.ops.get(pitchCommentTargetKey(COMMENT)), 't3_real');
    assert.deepEqual(fake.ops.hGetAll(pitchTargetsKey(SOURCE)), { [COMMENT]: 't3_real' });
  });

  it('still links a real edition, which is what the deletion cascade follows', async () => {
    await savePostMetadata({ id: 't3_real' }, 4, pitched(), false);
    assert.equal(fake.ops.get(pitchCommentTargetKey(COMMENT)), 't3_real');
    await linkPitchToSource('t3_other', SOURCE, 't1_x');
    assert.equal(fake.ops.get(pitchCommentTargetKey('t1_x')), 't3_other');
  });
});
