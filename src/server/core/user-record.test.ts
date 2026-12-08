import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { MAX_STORED_XP } from '../../shared/game';
import { createFakeRedis } from '../fake-redis';
import { beatFromScores, bankedXpFrom, bestsFrom, readBeat, readBests, readXp, recordBestsForDay } from './bests';
import { finalizedKey, finalizedUsersKey, scoreDistKey } from './hive/keys';
import { bestKey } from './hive';
import { pitchStatsFrom, readPitchStats } from './pitch-stats';
import { EMPTY_USER_RECORD, readUserRecord, readXpCounted, xpStateFrom } from './user-record';

/**
 * A player's bests, pitch counters and banked XP live in one hash, and
 * /state used to read that hash three times. The record is one read. What
 * these pin: it says exactly what the three readers say about the same hash
 * (whatever is in it), it costs one call, and it fails the way they did.
 */
const fake = createFakeRedis();
const POST = 't3_record';

const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  const quiet = console.error;
  console.error = () => undefined;
  try {
    return await run();
  } finally {
    console.error = quiet;
  }
};

/** A read that throws, in place of one of the client's own, for as long as `run` takes. */
const failing = async <T>(name: 'hGetAll' | 'hGet', run: () => Promise<T>): Promise<T> => {
  const holder = redis as unknown as Record<string, unknown>;
  const original = holder[name];
  holder[name] = async () => { throw new Error('redis down'); };
  try {
    return await run();
  } finally {
    holder[name] = original;
  }
};

describe('the player record', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('is one hGetAll of the player\'s hash, and says bests, pitch counters and banked XP', async () => {
    fake.ops.hSet(bestKey('ann'), { day: '250', streak: '6', perfect: '2', xp: '4000', pitched: '3', picked: '1' });
    fake.callLog.length = 0;
    const record = await readUserRecord('ann');
    assert.deepEqual(record, {
      bests: { day: 250, streak: 6, perfect: 2, broke: [] },
      pitchStats: { pitched: 3, picked: 1 },
      bankedXp: 4000,
    });
    assert.deepEqual(fake.callLog.map((call) => [call.name, call.key]), [['hGetAll', bestKey('ann')]]);
  });

  it('is the empty record for a player with nothing stored', async () => {
    assert.deepEqual(await readUserRecord('nobody'), EMPTY_USER_RECORD);
  });

  // The same hash, every shape it could be in: the record must not differ from the readers it replaced.
  const HASHES: Array<[string, Record<string, string>]> = [
    ['everything', { day: '250', streak: '6', perfect: '2', xp: '4000', pitched: '3', picked: '1' }],
    ['bests only (an older hash, no xp or pitch fields)', { day: '120', streak: '3', perfect: '0' }],
    ['XP only', { xp: '77' }],
    ['pitch counters only', { pitched: '9', picked: '4' }],
    ['text where numbers go', { day: 'abc', streak: '', perfect: 'NaN', xp: 'lots', pitched: 'x', picked: '' }],
    ['negative numbers', { day: '-5', streak: '-1', perfect: '-2', xp: '-300', pitched: '-4', picked: '-1' }],
    ['numbers with a tail', { day: '12px', streak: '3.9', perfect: '1e3', xp: '55.5', pitched: '2.5', picked: '7 ' }],
    ['XP past the cap', { xp: '99999999999' }],
    ['a field nobody reads', { day: '1', favourite: 'tea' }],
  ];
  for (const [name, hash] of HASHES) {
    it(`agrees with readBests, readPitchStats and readXp on a hash with ${name}`, async () => {
      fake.ops.hSet(bestKey('ann'), hash);
      const record = await readUserRecord('ann');
      assert.ok(record);
      assert.deepEqual(record.bests, await readBests('ann'));
      assert.deepEqual(record.pitchStats, await readPitchStats('ann'));
      assert.equal(record.bankedXp, (await readXp(POST, 'ann'))?.banked);
    });
  }

  it('keeps one player apart from another', async () => {
    fake.ops.hSet(bestKey('ann'), { day: '200', xp: '10', pitched: '1' });
    fake.ops.hSet(bestKey('bo'), { day: '100', xp: '20', picked: '2' });
    const [ann, bo] = await Promise.all([readUserRecord('ann'), readUserRecord('bo')]);
    assert.equal(ann?.bests.day, 200);
    assert.equal(bo?.pitchStats.picked, 2);
    assert.equal(bo?.bankedXp, 20);
  });

  it('keeps banked XP inside the cap', async () => {
    fake.ops.hSet(bestKey('ann'), { xp: '99999999999' });
    assert.equal((await readUserRecord('ann'))?.bankedXp, MAX_STORED_XP);
  });

  it('is null when the read fails, with the failure logged once, and play is not blocked', async () => {
    const errors: unknown[][] = [];
    const quiet = console.error;
    console.error = (...args: unknown[]) => { errors.push(args); };
    try {
      assert.equal(await failing('hGetAll', () => readUserRecord('ann')), null);
    } finally {
      console.error = quiet;
    }
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]?.[0]), /readUserRecord failed/);
  });

  it('the parsers are the readers\' own: a change to one is a change to the other', () => {
    const hash = { day: '9', streak: '2', perfect: '1', xp: '30', pitched: '4', picked: '5' };
    assert.deepEqual(bestsFrom(hash), { day: 9, streak: 2, perfect: 1, broke: [] });
    assert.equal(bankedXpFrom(hash), 30);
    assert.deepEqual(pitchStatsFrom(hash), { pitched: 4, picked: 5 });
    // hMGet answers null for a missing field: the same as no field.
    assert.deepEqual(pitchStatsFrom({ pitched: null, picked: undefined }), { pitched: 0, picked: 0 });
  });
});

describe('whether the edition\'s XP is already banked', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('is one hGet of the edition\'s finalize marker', async () => {
    fake.ops.hSet(finalizedUsersKey(POST), { ann: '1' });
    fake.callLog.length = 0;
    assert.equal(await readXpCounted(POST, 'ann'), true);
    assert.deepEqual(fake.callLog.map((call) => [call.name, call.key]), [['hGet', finalizedUsersKey(POST)]]);
  });

  it('is false until the player is finalized, and for another player\'s marker', async () => {
    assert.equal(await readXpCounted(POST, 'ann'), false);
    fake.ops.hSet(finalizedUsersKey(POST), { bo: '1' });
    assert.equal(await readXpCounted(POST, 'ann'), false);
  });

  it('is only the marker\'s "1": anything else is not counted', async () => {
    fake.ops.hSet(finalizedUsersKey(POST), { ann: '0', bo: 'yes' });
    assert.equal(await readXpCounted(POST, 'ann'), false);
    assert.equal(await readXpCounted(POST, 'bo'), false);
  });

  it('is null when the read fails, and does not throw', async () => {
    assert.equal(await quietly(() => failing('hGet', () => readXpCounted(POST, 'ann'))), null);
  });

  it('agrees with readXp\'s counted flag once the day is banked, and before', async () => {
    assert.equal((await readXp(POST, 'ann'))?.counted, await readXpCounted(POST, 'ann'));
    await recordBestsForDay(POST, 'ann', 180, 1, false);
    assert.equal((await readXp(POST, 'ann'))?.counted, true);
    assert.equal(await readXpCounted(POST, 'ann'), true);
  });
});

describe('the XP bar', () => {
  it('is the banked XP and whether it is counted', () => {
    const record = { ...EMPTY_USER_RECORD, bankedXp: 450 };
    assert.deepEqual(xpStateFrom(record, true), { banked: 450, counted: true });
    assert.deepEqual(xpStateFrom(record, false), { banked: 450, counted: false });
  });

  it('is left out when either part could not be read, as readXp is when its read fails', () => {
    assert.equal(xpStateFrom(null, true), null);
    assert.equal(xpStateFrom(null, false), null);
    assert.equal(xpStateFrom(EMPTY_USER_RECORD, null), null);
  });
});

describe('the standing from the score counts', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  const finalizeSome = async (count: number) => {
    for (let i = 0; i < count; i++) await recordBestsForDay(POST, `p${i}`, 100 + i * 7, 1, false);
  };

  it('is what readBeat says about the same counts, for every total and player count', async () => {
    await finalizeSome(14);
    fake.ops.set(finalizedKey(POST), '1');
    const raw = fake.ops.hGetAll(scoreDistKey(POST));
    for (const total of [0, 90, 100, 107, 150, 190, 300]) {
      for (const players of [0, 5, 10, 14, 15, 16, 40]) {
        assert.deepEqual(beatFromScores(raw, total, players), await readBeat(POST, total, players), `total ${total}, players ${players}`);
      }
    }
  });

  it('is nothing for no counts, and for a partial set (far fewer counted than played)', async () => {
    assert.equal(beatFromScores(null, 150, 12), null);
    await finalizeSome(12);
    const raw = fake.ops.hGetAll(scoreDistKey(POST));
    assert.ok(beatFromScores(raw, 150, 12));
    assert.equal(beatFromScores(raw, 150, 100), null);
  });
});
