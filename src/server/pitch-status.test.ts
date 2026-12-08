import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { interactionCompletionValue } from './claim-utils.js';
import { dayKey, pitchCommentTargetKey, pitchCreditsKey, postForDayKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';
import { readPitchStatus } from './routes/game/pitch-status.js';

const fake = createFakeRedis(0);
const SOURCE_DAY = 11;
const MARKER = interactionCompletionValue('t1_pitch');

describe('readPitchStatus', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('is null when no pitch was sent, or the marker has no comment id', async () => {
    assert.equal(await readPitchStatus(undefined, SOURCE_DAY), null);
    assert.equal(await readPitchStatus('done:v2', SOURCE_DAY), null);
    assert.equal(await readPitchStatus('pending:1:x', SOURCE_DAY), null);
  });

  it('is undecided while the next edition does not exist', async () => {
    assert.deepEqual(await readPitchStatus(MARKER, SOURCE_DAY), {
      commentId: 't1_pitch', ranIn: null, ranPostId: null, decided: false, bonusXp: 0,
    });
  });

  it('reports the edition a linked pitch ran in', async () => {
    fake.ops.set(pitchCommentTargetKey('t1_pitch'), 't3_next');
    fake.ops.set(dayKey('t3_next'), String(SOURCE_DAY + 1));
    assert.deepEqual(await readPitchStatus(MARKER, SOURCE_DAY), {
      commentId: 't1_pitch', ranIn: SOURCE_DAY + 2, ranPostId: 't3_next', decided: true, bonusXp: 0,
    });
  });

  it('reports the bonus XP that was banked for a picked pitch', async () => {
    fake.ops.set(pitchCommentTargetKey('t1_pitch'), 't3_next');
    fake.ops.set(dayKey('t3_next'), String(SOURCE_DAY + 1));
    fake.ops.hSet(pitchCreditsKey('t3_next'), { picked: '1', 'picked-xp': '100' });
    assert.equal((await readPitchStatus(MARKER, SOURCE_DAY))?.bonusXp, 100);
  });

  it('claims no bonus for a pick that was counted without one, or an unreadable amount', async () => {
    fake.ops.set(pitchCommentTargetKey('t1_pitch'), 't3_next');
    fake.ops.hSet(pitchCreditsKey('t3_next'), { picked: '1' });
    assert.equal((await readPitchStatus(MARKER, SOURCE_DAY))?.bonusXp, 0);
    fake.ops.hSet(pitchCreditsKey('t3_next'), { 'picked-xp': 'lots' });
    assert.equal((await readPitchStatus(MARKER, SOURCE_DAY))?.bonusXp, 0);
    fake.ops.hSet(pitchCreditsKey('t3_next'), { 'picked-xp': '-50' });
    assert.equal((await readPitchStatus(MARKER, SOURCE_DAY))?.bonusXp, 0);
  });

  it('claims no bonus for a pitch that was not picked', async () => {
    fake.ops.hSet(pitchCreditsKey('t3_other'), { picked: '1', 'picked-xp': '100' });
    fake.ops.hSet(postForDayKey(SOURCE_DAY + 1), { id: 't3_other' });
    assert.equal((await readPitchStatus(MARKER, SOURCE_DAY))?.bonusXp, 0);
  });

  it('still reports a picked pitch whose edition day is unreadable', async () => {
    fake.ops.set(pitchCommentTargetKey('t1_pitch'), 't3_next');
    const status = await readPitchStatus(MARKER, SOURCE_DAY);
    assert.equal(status?.ranIn, null);
    assert.equal(status?.ranPostId, 't3_next');
    assert.equal(status?.decided, true);
  });

  it('is decided, and not picked, once the next edition exists without a link', async () => {
    fake.ops.hSet(postForDayKey(SOURCE_DAY + 1), { id: 't3_other' });
    assert.deepEqual(await readPitchStatus(MARKER, SOURCE_DAY), {
      commentId: 't1_pitch', ranIn: null, ranPostId: null, decided: true, bonusXp: 0,
    });
  });

  it('ignores an edition other than the one right after the source post', async () => {
    fake.ops.hSet(postForDayKey(SOURCE_DAY + 2), { id: 't3_later' });
    fake.ops.hSet(postForDayKey(SOURCE_DAY), { id: 't3_same' });
    assert.equal((await readPitchStatus(MARKER, SOURCE_DAY))?.decided, false);
  });

  it('never throws: an unreadable status is undecided', async () => {
    const original = redis.get;
    (redis as { get: unknown }).get = async () => { throw new Error('redis down'); };
    const quiet = console.error;
    console.error = () => {};
    try {
      assert.deepEqual(await readPitchStatus(MARKER, SOURCE_DAY), {
        commentId: 't1_pitch', ranIn: null, ranPostId: null, decided: false, bonusXp: 0,
      });
    } finally {
      console.error = quiet;
      (redis as { get: unknown }).get = original;
    }
  });
});
