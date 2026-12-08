import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { readXp, recordBestsForDay } from './core/bests.js';
import { bestKey, USER_DATA_TTL_SECONDS } from './core/hive/keys.js';
import { creditPicked, creditPitched, readPickedBonus, readPitchStats } from './core/pitch-stats.js';
import { PITCH_PICKED_XP, xpForDay } from '../shared/game.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis(0);

describe('pitch counters', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('starts at zero', async () => {
    assert.deepEqual(await readPitchStats('nobody'), { pitched: 0, picked: 0 });
  });

  it('counts a pitch once per post, however often it is credited', async () => {
    assert.equal(await creditPitched('t3_a', 'ann'), true);
    assert.equal(await creditPitched('t3_a', 'ann'), false);
    assert.equal(await creditPitched('t3_a', 'ann'), false);
    assert.deepEqual(await readPitchStats('ann'), { pitched: 1, picked: 0 });
  });

  it('counts one pitch per post a player sends from', async () => {
    await creditPitched('t3_a', 'ann');
    await creditPitched('t3_b', 'ann');
    await creditPitched('t3_c', 'ann');
    await creditPitched('t3_d', 'ann');
    assert.deepEqual(await readPitchStats('ann'), { pitched: 4, picked: 0 });
  });

  it('counts different players on the same post separately', async () => {
    await Promise.all([creditPitched('t3_a', 'ann'), creditPitched('t3_a', 'bob')]);
    assert.deepEqual(await readPitchStats('ann'), { pitched: 1, picked: 0 });
    assert.deepEqual(await readPitchStats('bob'), { pitched: 1, picked: 0 });
  });

  it('never double counts when the same credit runs at once', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => creditPicked('t3_next', 'ann')));
    assert.equal(results.filter(Boolean).length, 1);
    assert.deepEqual(await readPitchStats('ann'), { pitched: 0, picked: 1 });
  });

  it('counts a pick once per edition, so a build that runs twice credits once', async () => {
    await creditPicked('t3_e1', 'ann');
    await creditPicked('t3_e1', 'ann');
    await creditPicked('t3_e2', 'ann');
    assert.deepEqual(await readPitchStats('ann'), { pitched: 0, picked: 2 });
  });

  it('reads pitched 4, picked 2', async () => {
    for (const id of ['t3_a', 't3_b', 't3_c', 't3_d']) await creditPitched(id, 'ann');
    for (const id of ['t3_e1', 't3_e2']) await creditPicked(id, 'ann');
    assert.deepEqual(await readPitchStats('ann'), { pitched: 4, picked: 2 });
  });

  it('keeps the counters on the user-data lifetime, with the markers', async () => {
    await creditPitched('t3_a', 'ann');
    assert.equal(fake.ttl(bestKey('ann')), USER_DATA_TTL_SECONDS);
    assert.equal(fake.ttl('post:t3_a:pitch-credits'), USER_DATA_TTL_SECONDS);
  });

  it('leaves the other bests alone', async () => {
    fake.ops.hSet(bestKey('ann'), { day: '270', streak: '5', xp: '400' });
    await creditPitched('t3_a', 'ann');
    const stored = fake.ops.hGetAll(bestKey('ann'));
    assert.equal(stored['day'], '270');
    assert.equal(stored['xp'], '400');
    assert.equal(stored['pitched'], '1');
  });

  it('never throws: a failed write is not a count, and a failed read is zeros', async () => {
    const original = redis.watch;
    const originalGet = redis.hMGet;
    (redis as { watch: unknown }).watch = async () => { throw new Error('redis down'); };
    (redis as { hMGet: unknown }).hMGet = async () => { throw new Error('redis down'); };
    const quiet = console.error;
    console.error = () => {};
    try {
      assert.equal(await creditPitched('t3_a', 'ann'), false);
      assert.equal(await creditPicked('t3_a', 'ann'), false);
      assert.deepEqual(await readPitchStats('ann'), { pitched: 0, picked: 0 });
    } finally {
      console.error = quiet;
      (redis as { watch: unknown }).watch = original;
      (redis as { hMGet: unknown }).hMGet = originalGet;
    }
  });

  it('writes the marker, the count and the XP together: a dropped commit leaves nothing behind', async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      fake.failNextExec();
      assert.equal(await creditPicked('t3_e1', 'ann'), false);
    } finally {
      console.error = quiet;
    }
    assert.deepEqual(await readPitchStats('ann'), { pitched: 0, picked: 0 });
    assert.equal(fake.ops.hGet(bestKey('ann'), 'xp'), undefined);
    assert.equal(fake.ops.hGet('post:t3_e1:pitch-credits', 'picked'), undefined);
    // The marker was not claimed, so the next build still credits it, once.
    assert.equal(await creditPicked('t3_e1', 'ann'), true);
    assert.deepEqual(await readPitchStats('ann'), { pitched: 0, picked: 1 });
    assert.equal(fake.ops.hGet(bestKey('ann'), 'xp'), String(PITCH_PICKED_XP));
  });
});

describe('the picked-pitch bonus', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('banks the bonus XP with the count, and shows as banked XP', async () => {
    assert.equal(await creditPicked('t3_e1', 'ann'), true);
    assert.equal(fake.ops.hGet(bestKey('ann'), 'xp'), String(PITCH_PICKED_XP));
    assert.deepEqual(await readXp('t3_e1', 'ann'), { banked: PITCH_PICKED_XP, counted: false });
  });

  it('pays once per edition, however often or however many times at once it is credited', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => creditPicked('t3_e1', 'ann')));
    assert.equal(results.filter(Boolean).length, 1);
    await creditPicked('t3_e1', 'ann');
    assert.equal(fake.ops.hGet(bestKey('ann'), 'xp'), String(PITCH_PICKED_XP));
    assert.deepEqual(await readPitchStats('ann'), { pitched: 0, picked: 1 });
  });

  it('pays again for each new edition a pitch of theirs runs in', async () => {
    await creditPicked('t3_e1', 'ann');
    await creditPicked('t3_e2', 'ann');
    assert.equal(fake.ops.hGet(bestKey('ann'), 'xp'), String(2 * PITCH_PICKED_XP));
    assert.deepEqual(await readPitchStats('ann'), { pitched: 0, picked: 2 });
  });

  it('pays only the author, and sending a pitch pays nothing', async () => {
    await creditPitched('t3_a', 'bob');
    await creditPicked('t3_e1', 'ann');
    assert.equal(fake.ops.hGet(bestKey('bob'), 'xp'), undefined);
    assert.equal(fake.ops.hGet(bestKey('ann'), 'xp'), String(PITCH_PICKED_XP));
  });

  it('records what was paid, with no username, so a screen only claims real XP', async () => {
    assert.equal(await readPickedBonus('t3_e1'), 0);
    await creditPicked('t3_e1', 'ann');
    assert.equal(await readPickedBonus('t3_e1'), PITCH_PICKED_XP);
    assert.equal(await readPickedBonus('t3_e2'), 0);
    assert.deepEqual(fake.ops.hGetAll('post:t3_e1:pitch-credits'), { picked: '1', 'picked-xp': String(PITCH_PICKED_XP) });
  });

  it('keeps the XP a player already banked, and a day banked after it adds on top', async () => {
    await recordBestsForDay('t3_d1', 'ann', 200, 1, false);
    await creditPicked('t3_e1', 'ann');
    await recordBestsForDay('t3_d2', 'ann', 150, 2, true);
    const total = 200 + PITCH_PICKED_XP + xpForDay({ total: 150, streak: 2, perfect: true });
    assert.equal((await readXp('t3_d2', 'ann'))?.banked, total);
    assert.equal(fake.ops.hGet(bestKey('ann'), 'picked'), '1');
  });

  it('loses nothing when a day is banked at the same moment a pick is credited', async () => {
    for (let round = 0; round < 8; round++) {
      fake.reset();
      await Promise.all([
        recordBestsForDay('t3_d1', 'ann', 100, 1, false),
        creditPicked('t3_e1', 'ann'),
        creditPitched('t3_a', 'ann'),
      ]);
      assert.equal((await readXp('t3_d1', 'ann'))?.banked, 100 + PITCH_PICKED_XP, `round ${round}`);
      assert.deepEqual(await readPitchStats('ann'), { pitched: 1, picked: 1 }, `round ${round}`);
    }
  });
});
