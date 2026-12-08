import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { reddit } from '@devvit/web/server';
import { BATTLES_PER_DAY, gameDayFor } from '../shared/game.js';
import type { Pick } from '../shared/game.js';
import { commitPlay } from './core/hive/play.js';
import { ensureAggregateMigrated, readAgg } from './core/hive/aggregate.js';
import { purgeAppPostData } from './core/hive/post-meta.js';
import {
  POST_DATA_TTL_SECONDS, TEST_POST_TTL_SECONDS, USER_DATA_TTL_SECONDS,
  aggKey, aggVersionKey, resultsKey, testPostKey, userCommentsKey,
} from './core/hive/keys.js';
import { placeOnChart } from './core/chart.js';
import { recordPlay, statsDateForDay } from './core/stats.js';
import { readWar, recordWar } from './core/war.js';
import { readTakes } from './core/takes.js';
import type { BattleDef } from './content.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const day = () => gameDayFor(new Date());
const picks: Pick[] = Array.from({ length: BATTLES_PER_DAY }, () => ({ side: 'A', guessA: 50 }));
const play = (post: string, user: string) =>
  commitPlay(post, user, { picks, day: day(), streakKey: `user:${user}:streak`, testPost: fake.ops.get(testPostKey(post)) === '1' });
const countOf = (key: string) => fake.hGetAllKeys.filter((k) => k === key).length;

describe('crowd aggregate retention', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('gives the aggregate and its version marker the same six-month lifetime on a normal post', async () => {
    await play('t3_live', 'alice');
    assert.equal(fake.ttl(aggKey('t3_live')), POST_DATA_TTL_SECONDS);
    assert.equal(fake.ttl(aggVersionKey('t3_live')), POST_DATA_TTL_SECONDS);
    assert.equal(fake.ttl(resultsKey('t3_live')), USER_DATA_TTL_SECONDS);
    assert.equal(fake.ttl('user:alice:streak'), USER_DATA_TTL_SECONDS);
  });

  it('keeps both on one lifetime after many later plays', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => play('t3_live', `p${i}`)));
    assert.equal(fake.ttl(aggKey('t3_live')), fake.ttl(aggVersionKey('t3_live')));
  });

  it('keeps the one-month lifetime on a test post', async () => {
    fake.ops.set(testPostKey('t3_test'), '1');
    await play('t3_test', 'alice');
    assert.equal(fake.ttl(aggKey('t3_test')), TEST_POST_TTL_SECONDS);
    assert.equal(fake.ttl(aggVersionKey('t3_test')), TEST_POST_TTL_SECONDS);
    // The plays hash and the temporary test streak are disposable too.
    assert.equal(fake.ttl(resultsKey('t3_test')), TEST_POST_TTL_SECONDS);
    assert.equal(fake.ttl('user:alice:streak'), TEST_POST_TTL_SECONDS);
  });

  it('uses the agreed lifetimes in days, so a wrong edit to a constant is caught', async () => {
    const DAY = 24 * 60 * 60;
    assert.equal(POST_DATA_TTL_SECONDS, 180 * DAY);
    assert.equal(USER_DATA_TTL_SECONDS, 30 * DAY);
    assert.equal(TEST_POST_TTL_SECONDS, 30 * DAY);
    await play('t3_live', 'alice');
    assert.equal(fake.ttl(aggKey('t3_live')), 180 * DAY);
    assert.equal(fake.ttl(aggVersionKey('t3_live')), 180 * DAY);
    assert.equal(fake.ttl(resultsKey('t3_live')), 30 * DAY);
    fake.ops.set(testPostKey('t3_test'), '1');
    await play('t3_test', 'bob');
    for (const key of [resultsKey('t3_test'), aggKey('t3_test'), aggVersionKey('t3_test')]) {
      assert.equal(fake.ttl(key), 30 * DAY, key);
    }
  });

  it('sets both lifetimes when an old post is migrated', async () => {
    const stored = JSON.stringify({ picks, streak: 1 });
    fake.ops.hSet(resultsKey('t3_old'), { a: stored, b: stored });
    await ensureAggregateMigrated('t3_old');
    assert.equal(fake.ttl(aggKey('t3_old')), POST_DATA_TTL_SECONDS);
    assert.equal(fake.ttl(aggVersionKey('t3_old')), POST_DATA_TTL_SECONDS);
    assert.equal((await readAgg('t3_old')).players, 2);
  });

  it('rebuilds an unmigrated post once, however many requests arrive together', async () => {
    const stored = JSON.stringify({ picks, streak: 1 });
    fake.ops.hSet(resultsKey('t3_old'), Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`u${i}`, stored])));
    const results = await Promise.allSettled(Array.from({ length: 100 }, () => ensureAggregateMigrated('t3_old')));
    assert.equal(results.filter((r) => r.status === 'rejected').length, 0);
    assert.equal(countOf(resultsKey('t3_old')), 1, 'the plays hash was read once');
    assert.equal((await readAgg('t3_old')).players, 300);
  });
});

describe('stats retention', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('sets the lifetime on every increment, so a missed first expire is repaired', async () => {
    const key = `stats:${statsDateForDay(day())}`;
    fake.ops.hSet(key, { plays: '7' }); // as if the first write's expire never happened
    assert.equal(fake.ttl(key), undefined);
    await recordPlay(day());
    assert.equal(fake.ttl(key), 60 * 60 * 24 * 45);
    assert.equal(fake.ops.hGetAll(key)['plays'], '8');
  });
});

describe('Community War cache', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());
  const battles = [{ a: 'Cats', b: 'Dogs', statA: 9, statB: 1 } as unknown as BattleDef];

  it('rebuilds once when many page loads find the cache empty', async () => {
    await recordWar('t3_w', battles);
    fake.hGetAllKeys.length = 0;
    const results = await Promise.all(Array.from({ length: 100 }, () => readWar()));
    assert.ok(results.every((top) => top[0]?.name === 'Cats'));
    assert.equal(countOf('war:wins'), 1);
  });

  it('writes the cache and its lifetime in one command, and then serves from it', async () => {
    await recordWar('t3_w', battles);
    await readWar();
    assert.ok((fake.ttl('war:top:v1') ?? 0) > 0 && (fake.ttl('war:top:v1') ?? 0) <= 60);
    fake.hGetAllKeys.length = 0;
    await readWar();
    assert.equal(countOf('war:wins'), 0);
  });

  it('does not cache a different limit', async () => {
    await recordWar('t3_w', battles);
    await readWar(3);
    assert.equal(fake.has('war:top:v1'), false);
  });
});

describe('edition deletion', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());
  const P = 't3_gone';
  const guard = (post: string, user: string) => `h:${post}:charted:guard:${user}`;

  it('removes chart guard keys, including for a player who only voted', async () => {
    fake.ops.set(`post:${P}:app`, '1');
    fake.ops.set(`post:${P}:day`, String(day()));
    fake.ops.set(`post:t3_other:app`, '1');
    await play(P, 'alice');
    await placeOnChart(P, 'alice', 2, day());
    await placeOnChart(P, 'voter', 4, day()); // never played
    await placeOnChart('t3_other', 'alice', 1, day());
    assert.ok(fake.has(guard(P, 'alice')) && fake.has(guard(P, 'voter')));
    await purgeAppPostData(P);
    assert.equal(fake.has(guard(P, 'alice')), false);
    assert.equal(fake.has(guard(P, 'voter')), false);
    assert.equal(fake.has(`h:${P}:charted`), false);
    assert.equal(fake.has(guard('t3_other', 'alice')), true, 'another edition is untouched');
  });
});

describe('readTakes', () => {
  before(() => {
    fake.install();
    const body = (take: string) => `⚔️ **SubClash #4**: 210/300\n\n🟩🟨🟩\n\n> ${take}`;
    const comment = (id: string, score: number) => ({
      id, authorName: `user_${id}`, body: body(`Take number ${id} is spicy`), score,
      permalink: `/r/x/comments/post/_/${id}/`, parentId: 't1_prompt', removed: false, spam: false,
      distinguishedBy: undefined, stickied: false,
    });
    Object.assign(reddit as unknown as Record<string, unknown>, {
      getCommentById: async () => ({ replies: { get: async () => [comment('t1_good', 9), comment('t1_typed', 8), comment('t1_also', 7)] } }),
      getAppUser: async () => ({ username: 'subclash-app' }),
    });
  });
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('asks the per-post index only about the comments it read, never the whole index', async () => {
    const post = 't3_takes1';
    fake.ops.set(`post:${post}:prompt`, 't1_prompt');
    // A big index of earlier commenters, plus the two comments recorded through the game.
    fake.ops.hSet(userCommentsKey(post), {
      ...Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`t1_old${i}`, '1'])),
      t1_good: '1', t1_also: '1',
    });
    const takes = await readTakes(post);
    assert.deepEqual(takes.map((t) => t.id), ['t1_good', 't1_also']); // t1_typed was not posted through the game
    assert.equal(countOf(userCommentsKey(post)), 0, 'the whole index was never read');
  });
});
