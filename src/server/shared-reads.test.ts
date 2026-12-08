import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { createFakeRedis } from './fake-redis';
import { resetPreviousMemoForTests } from './core/hive/previous';
import {
  TODAY, callRoute, crowd, freezeTime, makeBattles, picksFor, quietly, seedEdition, unfreezeTime,
} from './edition-fixtures';
import type { PlayerSeed } from './edition-fixtures';
import {
  aggKey, battlesKey, bestKey, finalizedKey, finalizedUsersKey, postDeletedKey, postForDayKey, scoreDistKey,
} from './core/hive/keys';

/**
 * Batch 4 at the route: a request reads a player's hash once and yesterday's
 * edition once, whoever asks and whichever route (/state, /summary) is
 * asking. round-trip-budget.test.ts pins the totals; these say which reads
 * make them up, so a total that is met by the wrong reads still fails.
 */
const fake = createFakeRedis(10, { virtualClock: true });
const TODAY_POST = 't3_today';
const YDAY_POST = 't3_yday';
const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };
const todays = [...crowd(12).filter((player) => player.username !== 'p01'), alice];

const seedYesterday = () =>
  seedEdition(fake, {
    postId: YDAY_POST, day: TODAY - 1, battles: makeBattles('y'),
    players: [...crowd(12), { username: 'alice', picks: picksFor('BAB'), streak: 2 }], finalized: true,
  });
const seedLive = async (extra: Partial<Parameters<typeof seedEdition>[1]> = {}) => {
  await seedYesterday();
  await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: todays, ...extra });
};

type Call = (typeof fake.callLog)[number];

/** The calls one request made (round trips only), after warming the all-time war's cache as a running app has it. */
const callsOf = async (user: string | undefined, path: string, postId = TODAY_POST) => {
  await quietly(() => callRoute(postId, undefined, 'GET', '/state'));
  // Keep the war cache warm without measuring the previous-edition memo.
  resetPreviousMemoForTests();
  const from = fake.callLog.length;
  const reply = await quietly(() => callRoute(postId, user, 'GET', path));
  return { reply, log: fake.callLog.slice(from).filter((call) => !call.queued) };
};
const about = (log: Call[], key: string) => log.filter((call) => call.key === key);

const holder = redis as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
const breakRead = (name: string, key: string): (() => void) => {
  const original = holder[name];
  if (!original) throw new Error(`no ${name}`);
  holder[name] = (...args: unknown[]) => (args[0] === key ? Promise.reject(new Error('redis down')) : original.apply(redis, args));
  return () => { holder[name] = original; };
};

describe('a player\'s hash, on /state', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  for (const [who, user] of [['a player', 'alice'], ['a newcomer', 'bob']] as const) {
    it(`is read once for ${who}, with one hGetAll: no hMGet, no single field`, async () => {
      await seedLive();
      const { reply, log } = await callsOf(user, '/state');
      assert.equal(reply.status, 200);
      assert.deepEqual(about(log, bestKey(user)).map((call) => call.name), ['hGetAll']);
    });
  }

  it('is read once on a closed, finalized edition too', async () => {
    await seedLive({ finalized: true });
    const { log } = await callsOf('alice', '/state');
    assert.deepEqual(about(log, bestKey('alice')).map((call) => call.name), ['hGetAll']);
  });

  it('answers with the bests, pitch counters and banked XP that hash holds', async () => {
    await seedLive();
    fake.ops.hSet(bestKey('alice'), { day: '250', streak: '6', perfect: '2', xp: '4000', pitched: '3', picked: '1' });
    const { reply } = await callsOf('alice', '/state');
    const body = reply.body as Record<string, unknown>;
    assert.deepEqual(body['bests'], { day: 250, streak: 6, perfect: 2, broke: [] });
    assert.deepEqual(body['pitchStats'], { pitched: 3, picked: 1 });
    assert.deepEqual(body['xp'], { banked: 4000, counted: false });
  });

  it('the marker that says the day is counted is read in the same round as the hash, so the two agree', async () => {
    await seedLive({ finalized: true });
    const { log } = await callsOf('alice', '/state');
    const [record] = about(log, bestKey('alice'));
    const [marker] = about(log, finalizedUsersKey(TODAY_POST));
    assert.ok(record && marker);
    assert.equal(marker.at, record.at, 'one round, as the finalizer commits both together');
  });

  it('the marker is read only for someone who played a real edition: the only case that shows XP', async () => {
    await seedLive();
    assert.equal(about((await callsOf('alice', '/state')).log, finalizedUsersKey(TODAY_POST)).length, 1, 'a player');
    assert.equal(about((await callsOf('bob', '/state')).log, finalizedUsersKey(TODAY_POST)).length, 0, 'a newcomer');
    assert.equal(about((await callsOf(undefined, '/state')).log, finalizedUsersKey(TODAY_POST)).length, 0, 'a logged-out visitor');

    fake.reset();
    await seedEdition(fake, { postId: 't3_test', day: TODAY, players: todays, test: true });
    const test = await callsOf('alice', '/state', 't3_test');
    assert.equal(about(test.log, finalizedUsersKey('t3_test')).length, 0, 'a test edition');
    assert.equal((test.reply.body as { xp: unknown }).xp, null);
  });

  it('a logged-out visitor has no pitch record, whatever sits under the stand-in name', async () => {
    await seedLive();
    fake.ops.hSet(bestKey('(logged out)'), { pitched: '5', picked: '2' });
    const { reply } = await callsOf(undefined, '/state');
    assert.deepEqual((reply.body as { pitchStats: unknown }).pitchStats, { pitched: 0, picked: 0 });
  });

  it('a failed read of the hash is no bests, no pitch counters and no XP bar, and the request is a 200', async () => {
    await seedLive();
    fake.ops.hSet(bestKey('alice'), { day: '250', xp: '4000', pitched: '3' });
    const unbreak = breakRead('hGetAll', bestKey('alice'));
    try {
      const { reply } = await callsOf('alice', '/state');
      assert.equal(reply.status, 200);
      const body = reply.body as Record<string, unknown>;
      assert.deepEqual(body['bests'], { day: 0, streak: 0, perfect: 0, broke: [] });
      assert.deepEqual(body['pitchStats'], { pitched: 0, picked: 0 });
      assert.equal(body['xp'], null);
      assert.ok(body['mine'], 'the rest of the state is there');
    } finally {
      unbreak();
    }
  });

  it('a failed read of the marker leaves the XP bar out and nothing else', async () => {
    await seedLive();
    const unbreak = breakRead('hGet', finalizedUsersKey(TODAY_POST));
    try {
      const { reply } = await callsOf('alice', '/state');
      assert.equal(reply.status, 200);
      const body = reply.body as { xp: unknown; bests: { day: number }; mine: unknown };
      assert.equal(body.xp, null);
      assert.ok(body.bests.day > 0);
      assert.ok(body.mine);
    } finally {
      unbreak();
    }
  });
});

describe('yesterday\'s edition, once for everything that is said about it', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  const yesterdayKeys = () => [
    postForDayKey(TODAY - 1), postDeletedKey(YDAY_POST), battlesKey(YDAY_POST), aggKey(YDAY_POST),
    finalizedKey(YDAY_POST), scoreDistKey(YDAY_POST),
  ];

  // The marker and the score counts are the standing's: read for a visitor of /summary who has not
  // played today (the marker beside the snapshot, to cost no round), the counts only for one who
  // has a play in yesterday's edition to place. /state never shows a standing.
  for (const [name, user, path, marker, counts] of [
    ['/state for a newcomer', 'bob', '/state', 0, 0],
    ['/state for someone who played yesterday and not today', 'p01', '/state', 0, 0],
    ['/summary for a newcomer', 'bob', '/summary', 1, 0],
    ['/summary for someone who played yesterday and not today (the teaser and the standing)', 'p01', '/summary', 1, 1],
  ] as const) {
    it(`${name}: every key of it is read once, the deleted flag twice`, async () => {
      await seedLive();
      const { reply, log } = await callsOf(user, path);
      assert.equal(reply.status, 200);
      const wanted = new Map<string, number>([
        [postDeletedKey(YDAY_POST), 2], [finalizedKey(YDAY_POST), marker], [scoreDistKey(YDAY_POST), counts],
      ]);
      for (const key of yesterdayKeys()) assert.equal(about(log, key).length, wanted.get(key) ?? 1, key);
    });
  }

  it('the standing and the teaser come out of the same read: the teaser is the same for a viewer who has a standing and one who has not', async () => {
    await seedLive();
    const [withStanding, without] = await Promise.all([
      callsOf('p01', '/summary'), callsOf('bob', '/summary'),
    ]);
    const a = withStanding.reply.body as { last: unknown; yesterday: unknown };
    const b = without.reply.body as { last: unknown; yesterday: unknown };
    assert.ok(a.yesterday, 'p01 has a standing');
    assert.equal(b.yesterday, null);
    assert.deepEqual(a.last, b.last);
    assert.ok(a.last);
  });

  it('a standing is not read for someone who played today, a closed day, a test edition or a logged-out visitor', async () => {
    await seedLive();
    for (const [who, user] of [['a player of today', 'alice'], ['a logged-out visitor', undefined]] as const) {
      const { log } = await callsOf(user, '/summary');
      assert.equal(about(log, finalizedKey(YDAY_POST)).length, 0, who);
    }
    fake.reset();
    await seedLive({ finalized: true });
    assert.equal(about((await callsOf('p01', '/summary')).log, finalizedKey(YDAY_POST)).length, 0, 'a closed day');
    fake.reset();
    await seedYesterday();
    await seedEdition(fake, { postId: 't3_test', day: TODAY, players: todays, test: true });
    assert.equal(about((await callsOf('p01', '/summary', 't3_test')).log, finalizedKey(YDAY_POST)).length, 0, 'a test edition');
  });

  it('a failed read about the viewer drops the standing and keeps the teaser, and the request is a 200', async () => {
    await seedLive();
    for (const [name, key] of [['get', finalizedKey(YDAY_POST)], ['hGetAll', scoreDistKey(YDAY_POST)]] as const) {
      const unbreak = breakRead(name, key);
      try {
        const { reply } = await callsOf('p01', '/summary');
        assert.equal(reply.status, 200, key);
        const body = reply.body as { last: unknown; yesterday: unknown };
        assert.equal(body.yesterday, null, key);
        assert.ok(body.last, key);
      } finally {
        unbreak();
      }
    }
  });

  it('a failed read of yesterday\'s edition fails the request, as the teaser\'s read did', async () => {
    await seedLive();
    for (const path of ['/state', '/summary']) {
      const unbreak = breakRead('hGetAll', aggKey(YDAY_POST));
      try {
        const { reply } = await callsOf('bob', path);
        assert.equal(reply.status, 500, path);
      } finally {
        unbreak();
      }
    }
  });
});
