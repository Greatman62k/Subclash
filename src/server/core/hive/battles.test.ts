import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BATTLES_PER_DAY } from '../../../shared/game';
import { createFakeRedis } from '../../fake-redis';
import { TODAY, freezeTime, makeBattles, makeBattlesWithPitch, seedEdition, unfreezeTime } from '../../edition-fixtures';
import { readBattles } from './battles';
import { battlesKey, pitchAuthorKey, pitchSourceCommentKey } from './keys';

const fake = createFakeRedis(10, { virtualClock: true });
const POST = 't3_today';

describe('readBattles', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  it('reads the snapshot and the two records that complete it in one round trip', async () => {
    await seedEdition(fake, { postId: POST, day: TODAY });
    const since = fake.clock();
    const from = fake.callLog.length;
    const battles = await readBattles(POST);
    assert.equal(battles.length, BATTLES_PER_DAY);
    assert.equal(fake.roundTrips(since), 1);
    assert.equal(fake.callLog.length - from, 3);
  });

  it('puts the pitch author and comment id back, from their own records, when the snapshot has none', async () => {
    const stored = makeBattlesWithPitch('someone');
    const last = stored[BATTLES_PER_DAY - 1];
    assert.ok(last);
    // As the snapshot is kept: no author, no comment id (they live in their own 30-day records).
    stored[BATTLES_PER_DAY - 1] = { ...last, author: undefined, pitchCommentId: undefined };
    fake.ops.set(battlesKey(POST), JSON.stringify(stored));
    fake.ops.set(pitchAuthorKey(POST), 'someone');
    fake.ops.set(pitchSourceCommentKey(POST), 't1_source');
    const battles = await readBattles(POST);
    const pitch = battles[BATTLES_PER_DAY - 1];
    assert.equal(pitch?.author, 'someone');
    assert.equal(pitch?.pitchCommentId, 't1_source');
  });

  it('does not overwrite an author or comment id the snapshot already has', async () => {
    fake.ops.set(battlesKey(POST), JSON.stringify(makeBattlesWithPitch('kept')));
    fake.ops.set(pitchAuthorKey(POST), 'other');
    fake.ops.set(pitchSourceCommentKey(POST), 't1_other');
    const pitch = (await readBattles(POST))[BATTLES_PER_DAY - 1];
    assert.equal(pitch?.author, 'kept');
    assert.equal(pitch?.pitchCommentId, 't1_pitch');
  });

  it('leaves a day with no pitch alone, even if those records exist', async () => {
    fake.ops.set(battlesKey(POST), JSON.stringify(makeBattles()));
    fake.ops.set(pitchAuthorKey(POST), 'someone');
    const battles = await readBattles(POST);
    assert.equal(battles.some((battle) => battle.author !== undefined), false);
  });

  it('is empty when nothing, something corrupt, or the wrong number of battles is stored', async () => {
    assert.deepEqual(await readBattles(POST), []);
    fake.ops.set(battlesKey(POST), '{not json');
    assert.deepEqual(await readBattles(POST), []);
    fake.ops.set(battlesKey(POST), JSON.stringify(makeBattles().slice(1)));
    assert.deepEqual(await readBattles(POST), []);
    fake.ops.set(battlesKey(POST), JSON.stringify(makeBattles().map(() => ({ nope: true }))));
    assert.deepEqual(await readBattles(POST), []);
  });
});
