import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { BATTLES_PER_DAY } from '../../shared/game';
import { createFakeRedis } from '../fake-redis';
import {
  TODAY, crowd, freezeTime, makeBattles, picksFor, quietly, seedEdition, unfreezeTime,
} from '../edition-fixtures';
import type { PlayerSeed } from '../edition-fixtures';
import { loadEdition, loadFrame, readGate } from './edition';
import { BattlesUnavailableError } from './seed';
import { DEFAULT_GRACE_MS } from './together';
import { getDay, isAggregateCurrent, isClosedOn, isPostClosed, isTestPost, readAgg, readMigratedAgg } from './hive';
import {
  aggKey, aggVersionKey, battlesKey, closedKey, dayKey, postDeletedKey, resultsKey, seedLockKey,
} from './hive/keys';

/**
 * The central edition loader: what it returns, how many rounds it takes, and
 * what it does when something is wrong. The route-level tests (state, summary,
 * the write routes) pin what players are told; these pin the loader itself.
 */
const LATENCY = 10;
const fake = createFakeRedis(LATENCY, { virtualClock: true });
const POST = 't3_today';
const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };
const players = [...crowd(6), alice];

const seed = (extra: Partial<Parameters<typeof seedEdition>[1]> = {}) =>
  seedEdition(fake, { postId: POST, day: TODAY, players, ...extra });

/** Runs `run` and says how many calls it made and how many round trips deep it was. */
const timed = async <T>(run: () => Promise<T>) => {
  const from = fake.callLog.length;
  const since = fake.clock();
  const value = await run();
  const log = fake.callLog.slice(from);
  return { value, log, calls: log.filter((call) => !call.queued).length, depth: fake.roundTrips(since), since };
};

const isBattlesUnavailable = (archived: boolean) => (error: unknown) =>
  error instanceof BattlesUnavailableError && error.archived === archived;

/** Collects rejections nobody handled while `run` executes and a moment after. */
const strayRejections = async (run: () => Promise<void>): Promise<unknown[]> => {
  const stray: unknown[] = [];
  const onStray = (reason: unknown) => { stray.push(reason); };
  process.on('unhandledRejection', onStray);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 30));
  } finally {
    process.off('unhandledRejection', onStray);
  }
  return stray;
};

describe('the closed rule', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  it('isClosedOn: closed by the date boundary or by the marker, open otherwise', () => {
    assert.equal(isClosedOn(TODAY, undefined), false);
    assert.equal(isClosedOn(TODAY, null), false);
    assert.equal(isClosedOn(TODAY, String(TODAY)), true);
    assert.equal(isClosedOn(TODAY - 1, undefined), true, 'yesterday is closed with no marker');
    assert.equal(isClosedOn(TODAY - 1, String(TODAY - 1)), true);
    assert.equal(isClosedOn(TODAY + 1, undefined), true, 'any day but today is closed, as it always was');
  });

  it('isPostClosed still gives the same answer, and skips the read for a past edition', async () => {
    await seed();
    let run = await timed(() => isPostClosed(POST, TODAY));
    assert.equal(run.value, false);
    assert.equal(run.calls, 1);
    run = await timed(() => isPostClosed(POST, TODAY - 1));
    assert.equal(run.value, true);
    assert.equal(run.calls, 0, 'a past edition is closed whatever its marker says');
    fake.ops.set(closedKey(POST), String(TODAY));
    assert.equal(await isPostClosed(POST, TODAY), true);
  });
});

describe('readGate', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  it('reads the day, the test flag and the closed marker in one round trip', async () => {
    await seed();
    const run = await timed(() => readGate(POST));
    assert.deepEqual(run.value, { day: TODAY, test: false, closed: false });
    assert.equal(run.calls, 3);
    assert.equal(run.depth, 1, 'asked one after another these were three round trips');
  });

  it('reads the closed marker for a past edition too: one more call than isPostClosed, one round trip fewer', async () => {
    // The trade, pinned. isPostClosed skips the marker for a past day, but it has to know the day first, so a write
    // route that asked for the day, the test flag and then the marker took a round for each. The gate asks all three
    // at once, which means the marker is read even when the day makes it irrelevant. Only a write to a past edition
    // pays for it: 1 call. Skipping it would need the day first, which puts a round in front of every write to
    // today's edition instead.
    await seed({ day: TODAY - 1 });
    const gate = await timed(() => readGate(POST));
    assert.deepEqual(gate.value, { day: TODAY - 1, test: false, closed: true });
    assert.equal(gate.calls, 3);
    assert.equal(gate.depth, 1);
    assert.ok(gate.log.some((call) => call.name === 'get' && call.key === closedKey(POST)), 'the marker was read');

    const oneAfterAnother = await timed(async () => {
      const day = await getDay(POST);
      await isTestPost(POST);
      return isPostClosed(POST, day ?? 0);
    });
    assert.equal(oneAfterAnother.value, true);
    assert.equal(oneAfterAnother.calls, 2, 'the marker was skipped');
    assert.equal(oneAfterAnother.depth, 2);
  });

  it('says closed for an early close, for a past day, and for a test edition only when it is', async () => {
    await seed({ closedOnly: true });
    assert.deepEqual(await readGate(POST), { day: TODAY, test: false, closed: true });

    fake.reset();
    await seed({ day: TODAY - 1 });
    assert.deepEqual(await readGate(POST), { day: TODAY - 1, test: false, closed: true });

    fake.reset();
    await seed({ test: true });
    assert.deepEqual(await readGate(POST), { day: TODAY, test: true, closed: false });
  });

  it('has no day for an edition that was never recorded, and is not closed (a caller checks the day first)', async () => {
    assert.deepEqual(await readGate(POST), { day: null, test: false, closed: false });
  });

  it('agrees with isPostClosed in every state an edition can be in', async () => {
    const states: Array<[string, Partial<Parameters<typeof seedEdition>[1]>]> = [
      ['open', {}], ['closed early', { closedOnly: true }], ['finalized', { finalized: true }],
      ['yesterday', { day: TODAY - 1 }], ['yesterday, finalized', { day: TODAY - 1, finalized: true }],
      ['test', { test: true }],
    ];
    for (const [name, extra] of states) {
      fake.reset();
      await seed(extra);
      const gate = await readGate(POST);
      assert.ok(gate.day !== null, name);
      assert.equal(gate.closed, await isPostClosed(POST, gate.day), name);
    }
  });
});

describe('the aggregate version', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  it('isAggregateCurrent is true only once the version marker is the current one', async () => {
    await seed();
    assert.equal(await isAggregateCurrent(POST), true);
    fake.ops.set(aggVersionKey(POST), '1');
    assert.equal(await isAggregateCurrent(POST), false, 'an older version is not current');
    fake.ops.del(aggVersionKey(POST));
    assert.equal(await isAggregateCurrent(POST), false);
  });

  it('readMigratedAgg reads the counts as they stand, and readAgg is the same once the post is migrated', async () => {
    await seed();
    assert.deepEqual(await readMigratedAgg(POST), await readAgg(POST));
    assert.equal((await readAgg(POST)).players, players.length);
  });

  it('readAgg still migrates an unmigrated post before it reads, so the counts are the real ones', async () => {
    await seed();
    fake.ops.del(aggVersionKey(POST));
    fake.ops.hSet(aggKey(POST), { n: '999', a0: '999' }); // a half-written aggregate
    const agg = await readAgg(POST);
    assert.equal(agg.players, players.length);
    assert.equal(fake.ops.get(aggVersionKey(POST)), '2');
  });
});

describe('loadFrame', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  it('gives the battles, the day, the test flag and the closed state in one round trip', async () => {
    const battles = await seed();
    const run = await timed(() => loadFrame(POST));
    assert.deepEqual(run.value, { postId: POST, battles, day: TODAY, test: false, closed: false });
    assert.equal(run.depth, 1);
  });

  it('reports a closed edition as closed, and a test edition as a test', async () => {
    await seed({ closedOnly: true, test: true });
    const frame = await loadFrame(POST);
    assert.equal(frame.closed, true);
    assert.equal(frame.test, true);
    fake.reset();
    await seed({ day: TODAY - 1 });
    assert.equal((await loadFrame(POST)).closed, true);
  });

  it('is an archived BattlesUnavailableError for a deleted edition, whatever else is still stored', async () => {
    await seed({ deleted: true });
    await assert.rejects(() => loadFrame(POST), isBattlesUnavailable(true));
  });

  it('is an archived BattlesUnavailableError for a past edition with no snapshot (it is never rebuilt from today)', async () => {
    await seed({ day: TODAY - 1 });
    fake.ops.del(battlesKey(POST));
    await assert.rejects(() => quietly(() => loadFrame(POST)), isBattlesUnavailable(true));
  });

  it('is a plain error, not BattlesUnavailableError, for a snapshot with no recorded day', async () => {
    await seed();
    fake.ops.del(dayKey(POST));
    await assert.rejects(
      () => loadFrame(POST),
      (error) => error instanceof Error && !(error instanceof BattlesUnavailableError) && /Missing edition day/.test(error.message)
    );
  });

  it('reads the day again after the snapshot was built, because what was read beside the missing snapshot is stale', async () => {
    // Another isolate is seeding this edition: it holds the lock, and writes the snapshot and the day a moment
    // after this request has already read "no day, no snapshot". ensureBattles waits for it and returns the battles.
    // The day it wrote must be the one the frame reports; the first read said null and would have been an error.
    const battles = makeBattles();
    fake.ops.set(seedLockKey(POST), 'another-isolate');
    setTimeout(() => {
      fake.ops.set(dayKey(POST), String(TODAY));
      fake.ops.set(battlesKey(POST), JSON.stringify(battles));
    }, 100);
    const frame = await quietly(() => loadFrame(POST));
    assert.equal(frame.day, TODAY);
    assert.equal(frame.battles.length, BATTLES_PER_DAY);
    assert.equal(frame.closed, false);
  });
});

describe('loadEdition', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  const plain = { early: async () => 'early', next: async () => 'next' };

  it('gives the same edition the reads gave one after another', async () => {
    const battles = await seed();
    const { edition } = await loadEdition(POST, plain);
    assert.deepEqual(edition, {
      postId: POST, battles, day: TODAY, test: false, closed: false, agg: await readAgg(POST),
    });
    assert.equal(edition.agg.players, players.length);
  });

  it('takes two rounds, and a round trip for each of its own reads is all it costs', async () => {
    await seed();
    const run = await timed(() => loadEdition(POST, plain));
    assert.equal(run.depth, 2);
    // deleted, battles + 2 identity records, day, test, closed, version, then the counts.
    assert.equal(run.calls, 9);
  });

  it('starts the caller\'s early reads with round 1 and its next reads with round 2, beside the counts', async () => {
    await seed();
    const run = await timed(() => loadEdition(POST, {
      early: () => redis.get('probe:early').then(() => 'e'),
      next: () => redis.get('probe:next').then(() => 'n'),
    }));
    const at = (name: string, key: string) => run.log.find((call) => call.name === name && call.key === key)?.at;
    const round1 = run.since;
    const round2 = run.since + LATENCY;
    assert.equal(at('get', postDeletedKey(POST)), round1);
    assert.equal(at('get', 'probe:early'), round1, 'the viewer\'s own records are read with the edition');
    assert.equal(at('get', 'probe:next'), round2);
    assert.equal(at('hGetAll', aggKey(POST)), round2, 'the counts wait for the version marker, and for nothing else');
  });

  it('hands the early result and the frame to the next reads', async () => {
    const battles = await seed({ closedOnly: true });
    let seen: unknown;
    const { early, next } = await loadEdition(POST, {
      early: async () => ({ who: 'alice' }),
      next: async (frame, fromEarly) => { seen = { frame, fromEarly }; return frame.day; },
    });
    assert.deepEqual(early, { who: 'alice' });
    assert.equal(next, TODAY);
    assert.deepEqual(seen, {
      frame: { postId: POST, battles, day: TODAY, test: false, closed: true },
      fromEarly: { who: 'alice' },
    });
  });

  it('never reads the counts of an unmigrated post before it has migrated it', async () => {
    await seed();
    fake.ops.del(aggVersionKey(POST));
    fake.ops.hSet(aggKey(POST), { n: '999', a0: '999', b0: '999' }); // what a half-migrated post looks like
    const run = await timed(() => loadEdition(POST, plain));
    assert.equal(run.value.edition.agg.players, players.length, 'the totals are the rebuilt ones');
    assert.equal(fake.ops.get(aggVersionKey(POST)), '2');
    const exec = run.log.findIndex((call) => call.name === 'exec');
    const counts = run.log.findIndex((call) => call.name === 'hGetAll' && call.key === aggKey(POST));
    assert.ok(exec >= 0 && counts > exec, 'the migration committed, and only then were the counts read');
  });

  it('a post that is already migrated pays for no migration at all', async () => {
    await seed();
    const run = await timed(() => loadEdition(POST, plain));
    assert.equal(run.log.some((call) => call.name === 'watch'), false);
  });

  it('is an archived BattlesUnavailableError for a deleted edition, and never starts the next reads', async () => {
    await seed({ deleted: true });
    let nextRan = false;
    let earlyRan = false;
    await assert.rejects(
      () => loadEdition(POST, {
        early: async () => { earlyRan = true; return 1; },
        next: async () => { nextRan = true; return 2; },
      }),
      isBattlesUnavailable(true)
    );
    assert.equal(earlyRan, true, 'the early reads were already running beside the deleted flag');
    assert.equal(nextRan, false);
    assert.equal(fake.ops.get(postDeletedKey(POST)), '1');
  });

  it('an edition that fails to load reads no counts and migrates nothing', async () => {
    await seed({ deleted: true });
    fake.ops.del(aggVersionKey(POST));
    const from = fake.callLog.length;
    await assert.rejects(() => loadEdition(POST, plain));
    const calls = fake.callLog.slice(from);
    assert.equal(calls.some((call) => call.name === 'watch' || call.name === 'hGetAll'), false);
    assert.equal(fake.has(aggVersionKey(POST)), false, 'nothing was written for a deleted edition');
  });

  it('an early read that throws before it returns a promise still ends as a rejection, with nothing left unhandled', async () => {
    await seed();
    const boom = new Error('thrown early');
    const stray = await strayRejections(async () => {
      await assert.rejects(
        () => loadEdition(POST, {
          early: () => { throw boom; },
          next: async () => 'never',
        }),
        (error) => error === boom
      );
    });
    assert.deepEqual(stray, []);
  });

  it('a deleted edition is reported after the grace even when an early read never lands', async () => {
    // The early reads cannot be cancelled, only stopped being waited for. A viewer read that is stuck must not keep
    // a request for a deleted edition waiting: it answers once the edition's own failure is in and the grace is out.
    await seed({ deleted: true });
    const stray = await strayRejections(async () => {
      // Date is frozen in this file, so the wait is timed on the performance clock.
      const startedAt = performance.now();
      await assert.rejects(
        () => loadEdition(POST, { early: () => new Promise<never>(() => undefined), next: async () => 0 }),
        isBattlesUnavailable(true)
      );
      const waited = performance.now() - startedAt;
      assert.ok(waited >= DEFAULT_GRACE_MS - 50, `waited ${waited} ms: the grace was skipped`);
      assert.ok(waited < DEFAULT_GRACE_MS + 1_000, `waited ${waited} ms: held by the stuck read`);
    });
    assert.deepEqual(stray, []);
  });

  it('a deleted edition is reported at once when the early reads land in the same round, as they do on Redis', async () => {
    await seed({ deleted: true });
    const startedAt = performance.now();
    await assert.rejects(
      () => loadEdition(POST, { early: () => redis.hGet(resultsKey(POST), 'alice'), next: async () => 0 }),
      isBattlesUnavailable(true)
    );
    assert.ok(performance.now() - startedAt < DEFAULT_GRACE_MS, 'nothing was left running, so no grace was spent');
  });

  it('when the edition and an early read both fail, the edition\'s error is the one reported', async () => {
    await seed({ deleted: true });
    await assert.rejects(
      () => loadEdition(POST, { early: async () => { throw new Error('early read failed'); }, next: async () => 0 }),
      isBattlesUnavailable(true)
    );
  });

  it('a failing next read rejects with its own error, after the counts were read, and leaves nothing unhandled', async () => {
    await seed();
    const boom = new Error('next failed');
    let countsDone = false;
    const stray = await strayRejections(async () => {
      await assert.rejects(
        () => loadEdition(POST, {
          early: async () => 1,
          next: async () => { throw boom; },
        }).finally(() => { countsDone = fake.callLog.some((call) => call.name === 'hGetAll' && call.key === aggKey(POST)); }),
        (error) => error === boom
      );
    });
    assert.equal(countsDone, true, 'it did not answer while a read was still running');
    assert.deepEqual(stray, []);
  });

  it('a stored play is still found by an early read that runs beside the edition', async () => {
    await seed();
    const { early } = await loadEdition(POST, {
      early: () => redis.hGet(resultsKey(POST), 'alice'),
      next: async () => null,
    });
    assert.ok(early && JSON.parse(early).streak === 3);
  });
});
