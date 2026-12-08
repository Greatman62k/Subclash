import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { BATTLES_PER_DAY } from '../../../shared/game';
import { createFakeRedis } from '../../fake-redis';
import { TODAY, crowd, freezeTime, makeBattles, picksFor, quietly, seedEdition, unfreezeTime } from '../../edition-fixtures';
import type { PlayerSeed } from '../../edition-fixtures';
import { yesterdayStanding } from '../../routes/game/yesterday';
import { readAgg } from './aggregate';
import { finalizePost } from '../finalize';
import { commitPlay } from './play';
import { readBattles } from './battles';
import { aggKey, aggVersionKey, battlesKey, finalizedKey, postDeletedKey, postForDayKey, resultsKey, scoreDistKey, streakKey } from './keys';
import { loadPrevious, resetPreviousMemoForTests, setPreviousMemoClockForTests } from './previous';
import { recapFrom } from './recap';

/**
 * The edition before this one, loaded once for the teaser and the standing.
 * The route tests (state, summary) pin what players are told; these pin the
 * loader: what it reads, in how many rounds, and what it does when the edition
 * is deleted, half read, or a read about the viewer fails.
 */
const LATENCY = 10;
const fake = createFakeRedis(LATENCY, { virtualClock: true });
const YDAY = 't3_yday';
const alice: PlayerSeed = { username: 'alice', picks: picksFor('BAB'), streak: 2 };

const seedYesterday = (extra: Partial<Parameters<typeof seedEdition>[1]> = {}) =>
  seedEdition(fake, { postId: YDAY, day: TODAY - 1, battles: makeBattles('y'), players: [...crowd(12), alice], finalized: true, ...extra });

const timed = async <T>(run: () => Promise<T>) => {
  const from = fake.callLog.length;
  const since = fake.clock();
  const value = await run();
  const log = fake.callLog.slice(from).filter((call) => !call.queued);
  return { value, log, calls: log.length, depth: fake.roundTrips(since) };
};

type Name = 'get' | 'hGet' | 'hGetAll';

/** Runs `effect` once the real call for `key` has answered: a deletion trigger that lands while a read is under way. */
const tap = (name: Name, key: string, effect: () => void): (() => void) => {
  const holder = redis as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const original = holder[name];
  if (!original) throw new Error(`no ${name}`);
  holder[name] = async (...args: unknown[]) => {
    const value = await original.apply(redis, args);
    if (args[0] === key) effect();
    return value;
  };
  return () => { holder[name] = original; };
};

/** Makes the read of `key` throw, as a dropped connection would. */
const breakRead = (name: Name, key: string): (() => void) => {
  const holder = redis as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const original = holder[name];
  if (!original) throw new Error(`no ${name}`);
  holder[name] = (...args: unknown[]) =>
    args[0] === key ? Promise.reject(new Error('redis down')) : original.apply(redis, args);
  return () => { holder[name] = original; };
};

const deleteIt = () => { fake.ops.set(postDeletedKey(YDAY), '1'); };

describe('loadPrevious', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  it('is null on the first day, and reads nothing for it', async () => {
    const { value, calls } = await timed(() => loadPrevious(0, 'alice'));
    assert.equal(value, null);
    assert.equal(calls, 0);
  });

  it('is null when no edition was posted for the day before, after the one lookup that says so', async () => {
    const { value, calls, depth } = await timed(() => loadPrevious(TODAY, 'alice'));
    assert.equal(value, null);
    assert.deepEqual([calls, depth], [1, 1]);
  });

  it('gives the snapshot and the counts of that edition, as read one at a time', async () => {
    await seedYesterday();
    const previous = await loadPrevious(TODAY);
    assert.ok(previous);
    assert.equal(previous.postId, YDAY);
    assert.equal(previous.battles.length, BATTLES_PER_DAY);
    assert.deepEqual(previous.battles, await readBattles(YDAY));
    assert.deepEqual(previous.agg, await readAgg(YDAY));
    assert.equal(previous.play, undefined, 'no viewer was named, so no play was read');
    assert.equal(previous.scores, null);
  });

  it('for the teaser alone: 8 calls in 4 rounds (the lookup, then 5 side by side, then the counts, then the recheck)', async () => {
    await seedYesterday();
    const { calls, depth } = await timed(() => loadPrevious(TODAY));
    assert.deepEqual([calls, depth], [8, 4]);
  });

  it('for the standing as well: 3 more calls (the play, the marker, the score counts), in the same 4 rounds', async () => {
    await seedYesterday();
    const { value, calls, depth } = await timed(() => loadPrevious(TODAY, 'alice'));
    assert.deepEqual([calls, depth], [11, 4]);
    assert.ok(value?.play, 'alice\'s play');
    assert.ok(value.scores && Object.keys(value.scores).length > 0, 'the score counts');
  });

  it('reads every key of the edition once, except the deleted flag, which is read again on purpose', async () => {
    await seedYesterday();
    const { log } = await timed(() => loadPrevious(TODAY, 'alice'));
    const reads = new Map<string, number>();
    for (const call of log) reads.set(`${call.name} ${call.key}`, (reads.get(`${call.name} ${call.key}`) ?? 0) + 1);
    const repeated = [...reads].filter(([, count]) => count > 1);
    assert.deepEqual(repeated, [[`get ${postDeletedKey(YDAY)}`, 2]]);
  });

  it('gives the viewer\'s play as stored, and nothing when they have none', async () => {
    await seedYesterday();
    const mine = await loadPrevious(TODAY, 'alice');
    assert.equal(mine?.play, fake.ops.hGet(resultsKey(YDAY), 'alice'));
    const stranger = await loadPrevious(TODAY, 'stranger');
    assert.equal(stranger?.play, undefined);
  });

  it('reads the score counts only for a viewer with a play there, and only once it is finalized', async () => {
    const scoreReads = () => fake.callLog.filter((call) => call.name === 'hGetAll' && call.key === scoreDistKey(YDAY)).length;

    await seedYesterday();
    fake.callLog.length = 0;
    assert.equal((await loadPrevious(TODAY, 'stranger'))?.scores, null);
    assert.equal(scoreReads(), 0, 'no play there: nothing to compare');
    assert.equal((await loadPrevious(TODAY))?.scores, null);
    assert.equal(scoreReads(), 0, 'no viewer named');

    fake.reset();
    resetPreviousMemoForTests();
    await seedYesterday({ finalized: false });
    assert.equal((await loadPrevious(TODAY, 'alice'))?.scores, null);
    assert.equal(scoreReads(), 0, 'not finalized: the counts are not whole');
  });

  it('does not cache unfinalized score counts, then picks them up once finalization completes', async () => {
    await seedYesterday({ finalized: false });
    const waiting = await loadPrevious(TODAY, 'alice');
    assert.ok(waiting);
    assert.equal(waiting.scores, null);
    assert.equal(fake.callLog.some((call) => call.name === 'hGetAll' && call.key === scoreDistKey(YDAY)), false);

    assert.equal(await finalizePost(YDAY, TODAY - 1), 'finalized');
    const finished = await loadPrevious(TODAY, 'alice');
    assert.ok(finished?.scores && Object.keys(finished.scores).length > 0);
  });

  it('the previous-day aggregate cannot change after the calendar-day close', async () => {
    await seedYesterday();
    const before = await readAgg(YDAY);
    const latePlay = await commitPlay(YDAY, 'late-player', {
      picks: picksFor('ABA'), day: TODAY - 1, streakKey: streakKey('late-player'),
    });
    assert.equal(latePlay.claimed, false);
    assert.equal(latePlay.closed, true);
    assert.deepEqual(await readAgg(YDAY), before);
  });

  it('reads the score counts after the finalized marker was seen, never beside it', async () => {
    await seedYesterday();
    const { log } = await timed(() => loadPrevious(TODAY, 'alice'));
    const marker = log.find((call) => call.name === 'get' && call.key === finalizedKey(YDAY));
    const counts = log.find((call) => call.name === 'hGetAll' && call.key === scoreDistKey(YDAY));
    assert.ok(marker && counts);
    assert.ok(counts.at >= marker.at + LATENCY, `marker at ${marker.at}, counts at ${counts.at}`);
  });

  it('is null for a deleted edition, and reads no counts for it', async () => {
    await seedYesterday({ deleted: true });
    const { value, log, depth } = await timed(() => loadPrevious(TODAY, 'alice'));
    assert.equal(value, null);
    assert.equal(log.some((call) => call.key === aggKey(YDAY) || call.key === scoreDistKey(YDAY)), false);
    assert.equal(depth, 2, 'the lookup, then the round that holds the flag');
  });

  it('is null when the deletion lands while the snapshot is being read', async () => {
    await seedYesterday();
    const untap = tap('get', battlesKey(YDAY), deleteIt);
    try {
      assert.equal(await loadPrevious(TODAY, 'alice'), null);
    } finally {
      untap();
    }
  });

  it('is null when the deletion lands while the counts are being read', async () => {
    await seedYesterday();
    const untap = tap('hGetAll', aggKey(YDAY), deleteIt);
    try {
      assert.equal(await loadPrevious(TODAY), null);
    } finally {
      untap();
    }
  });

  it('is null when the deletion lands while the score counts are being read', async () => {
    await seedYesterday();
    const untap = tap('hGetAll', scoreDistKey(YDAY), deleteIt);
    try {
      assert.equal(await loadPrevious(TODAY, 'alice'), null);
    } finally {
      untap();
    }
  });

  it('a failed read about the viewer does not fail the load: the edition is there, the standing is not', async () => {
    await seedYesterday();
    for (const [name, key] of [['hGet', resultsKey(YDAY)], ['get', finalizedKey(YDAY)], ['hGetAll', scoreDistKey(YDAY)]] as const) {
      const unbreak = breakRead(name, key);
      try {
        const previous = await quietly(() => loadPrevious(TODAY, 'alice'));
        assert.ok(previous, `${name} ${key}`);
        assert.equal(previous.battles.length, BATTLES_PER_DAY);
        assert.equal(yesterdayStanding(previous, TODAY), null, `${name} ${key}: no standing from a half-read day`);
      } finally {
        unbreak();
      }
    }
  });

  it('a failed read of the edition itself fails the load, as the teaser\'s read always did', async () => {
    await seedYesterday();
    for (const [name, key] of [['get', battlesKey(YDAY)], ['hGetAll', aggKey(YDAY)], ['get', postDeletedKey(YDAY)], ['hGet', postForDayKey(TODAY - 1)]] as const) {
      const unbreak = breakRead(name, key);
      try {
        await assert.rejects(() => quietly(() => loadPrevious(TODAY, 'alice')), /redis down/, `${name} ${key}`);
      } finally {
        unbreak();
      }
    }
  });

  it('migrates a post whose counts were never migrated before it reads them, as readAgg does', async () => {
    await seedYesterday();
    const expected = (await readAgg(YDAY)).battles;
    fake.ops.del(aggKey(YDAY), aggVersionKey(YDAY));
    fake.callLog.length = 0;
    const previous = await loadPrevious(TODAY);
    assert.deepEqual(previous?.agg.battles, expected);
    assert.ok(fake.callLog.some((call) => call.name === 'watch'), 'the rebuild ran');
  });

  it('a warm memo hit reads only the deletion flag for a teaser request', async () => {
    await seedYesterday();
    assert.ok(await loadPrevious(TODAY));
    fake.callLog.length = 0;

    const { value, log, depth } = await timed(() => loadPrevious(TODAY));
    assert.ok(value);
    assert.deepEqual(log.map((call) => [call.name, call.key]), [['get', postDeletedKey(YDAY)]]);
    assert.equal(depth, 1);
  });

  it('expires the shared edition after 60 seconds', async () => {
    await seedYesterday();
    let now = 10_000;
    setPreviousMemoClockForTests(() => now);
    assert.ok(await loadPrevious(TODAY));

    fake.callLog.length = 0;
    now += 59_999;
    assert.ok(await loadPrevious(TODAY));
    assert.equal(fake.callLog.some((call) => call.key === battlesKey(YDAY)), false);

    fake.callLog.length = 0;
    now += 1;
    assert.ok(await loadPrevious(TODAY));
    assert.equal(fake.callLog.some((call) => call.key === battlesKey(YDAY)), true);
  });

  it('keeps the viewer play live on a warm hit and rechecks deletion after it', async () => {
    await seedYesterday();
    assert.ok(await loadPrevious(TODAY, 'alice'));
    fake.callLog.length = 0;

    const { value, log, depth } = await timed(() => loadPrevious(TODAY, 'alice'));
    assert.ok(value?.play);
    assert.deepEqual(log.map((call) => [call.name, call.key]), [
      ['hGet', resultsKey(YDAY)],
      ['get', postDeletedKey(YDAY)],
    ]);
    assert.equal(depth, 2, 'the live play is read first; the final deletion check follows it in its own round');
  });

  it('checks deletion on a memo hit and invalidates the cached edition', async () => {
    await seedYesterday();
    assert.ok(await loadPrevious(TODAY));
    fake.ops.set(postDeletedKey(YDAY), '1');
    fake.callLog.length = 0;

    assert.equal(await loadPrevious(TODAY), null);
    assert.deepEqual(fake.callLog.filter((call) => !call.queued).map((call) => [call.name, call.key]), [
      ['get', postDeletedKey(YDAY)],
    ]);
  });

  it('does not cache a failed edition load', async () => {
    await seedYesterday();
    const unbreak = breakRead('get', battlesKey(YDAY));
    try {
      await assert.rejects(() => quietly(() => loadPrevious(TODAY)), /redis down/);
    } finally {
      unbreak();
    }

    assert.ok(await loadPrevious(TODAY));
    assert.equal(fake.callLog.filter((call) => call.name === 'get' && call.key === battlesKey(YDAY)).length, 2);
  });

  it('coalesces concurrent first loads but keeps a deletion check per request', async () => {
    await seedYesterday();
    fake.callLog.length = 0;
    const values = await Promise.all([
      loadPrevious(TODAY),
      loadPrevious(TODAY, 'alice'),
      loadPrevious(TODAY, 'p00'),
    ]);
    assert.ok(values.every(Boolean));
    assert.equal(fake.callLog.filter((call) => call.name === 'hGet' && call.key === postForDayKey(TODAY - 1)).length, 1);
    assert.equal(fake.callLog.filter((call) => call.name === 'get' && call.key === battlesKey(YDAY)).length, 1);
    assert.equal(fake.callLog.filter((call) => call.name === 'hGetAll' && call.key === aggKey(YDAY)).length, 1);
    assert.equal(fake.callLog.filter((call) => call.name === 'hGetAll' && call.key === scoreDistKey(YDAY)).length, 1);
    assert.equal(fake.callLog.filter((call) => call.name === 'get' && call.key === postDeletedKey(YDAY)).length, 4,
      'one initial check in the shared load, then one final check for each caller');
  });

  it('keeps each viewer play live while sharing finalized score counts', async () => {
    await seedYesterday();
    const aliceFirst = await loadPrevious(TODAY, 'alice');
    assert.ok(aliceFirst?.play);
    assert.ok(aliceFirst.scores);

    const changedAlice = JSON.stringify({ picks: picksFor('AAA'), streak: 7 });
    const bobPlay = JSON.stringify({ picks: picksFor('BBB'), streak: 3 });
    fake.ops.hSet(resultsKey(YDAY), { alice: changedAlice, bob: bobPlay });
    fake.callLog.length = 0;

    const [aliceAgain, bob] = await Promise.all([
      loadPrevious(TODAY, 'alice'),
      loadPrevious(TODAY, 'bob'),
    ]);
    assert.equal(aliceAgain?.play, changedAlice);
    assert.equal(bob?.play, bobPlay);
    assert.notEqual(aliceAgain?.play, bob?.play);
    assert.ok(aliceAgain?.scores);
    assert.ok(bob?.scores);
    assert.equal(fake.callLog.filter((call) => call.name === 'hGetAll' && call.key === scoreDistKey(YDAY)).length, 0,
      'the finalized distribution was already memoized');
    assert.equal(fake.callLog.filter((call) => call.name === 'hGet' && call.key === resultsKey(YDAY)).length, 2,
      'each viewer still gets a live play read');
  });

  it('does not cache a failed finalized score-count read', async () => {
    await seedYesterday();
    const key = scoreDistKey(YDAY);
    const holder = redis as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const original = holder['hGetAll'];
    if (!original) throw new Error('no hGetAll');
    let attempts = 0;
    holder['hGetAll'] = (...args: unknown[]) => {
      if (args[0] === key && attempts++ === 0) return Promise.reject(new Error('redis down'));
      return original.apply(redis, args);
    };
    try {
      const failed = await quietly(() => loadPrevious(TODAY, 'alice'));
      assert.ok(failed);
      assert.equal(failed.scores, null);

      const recovered = await loadPrevious(TODAY, 'alice');
      assert.ok(recovered?.scores);
    } finally {
      holder['hGetAll'] = original;
    }

    assert.equal(attempts, 2, 'the failed read was retried rather than cached');
    assert.equal(fake.callLog.filter((call) => call.name === 'hGetAll' && call.key === key).length, 1,
      'the fake records the successful retry; the injected failure happens above it');
  });

  it('does not memoize a failed aggregate load', async () => {
    await seedYesterday();
    const unbreak = breakRead('hGetAll', aggKey(YDAY));
    try {
      await assert.rejects(() => quietly(() => loadPrevious(TODAY)), /redis down/);
    } finally {
      unbreak();
    }

    assert.ok(await loadPrevious(TODAY));
    assert.equal(fake.callLog.filter((call) => call.name === 'hGetAll' && call.key === aggKey(YDAY)).length, 2);
  });

  it('returns no previous edition for a missing or incomplete snapshot, and does not memoize that absence', async () => {
    await seedYesterday();
    const snapshot = makeBattles('y');

    fake.ops.del(battlesKey(YDAY));
    assert.equal(await loadPrevious(TODAY), null);

    fake.ops.set(battlesKey(YDAY), JSON.stringify(snapshot.slice(0, BATTLES_PER_DAY - 1)));
    assert.equal(await loadPrevious(TODAY), null);

    fake.ops.set(battlesKey(YDAY), JSON.stringify(snapshot));
    assert.ok(await loadPrevious(TODAY));
  });
});

describe('recapFrom', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  const agg = (splits: Array<[number, number]>) => ({
    players: splits.reduce((sum, [a, b]) => sum + a + b, 0),
    battles: splits.map(([backersA, backersB]) => ({ backersA, backersB })),
  });
  const battles = makeBattles();

  it('is nothing for no edition, no snapshot, or a day nobody played', () => {
    assert.equal(recapFrom(null), null);
    assert.equal(recapFrom({ battles: [], agg: agg([]) }), null);
    assert.equal(recapFrom({ battles, agg: agg([[0, 0], [0, 0], [0, 0]]) }), null);
  });

  it('is the fight that came closest to an even split', () => {
    const recap = recapFrom({ battles, agg: agg([[90, 10], [52, 48], [70, 30]]) });
    assert.equal(recap?.a, battles[1]?.a);
    assert.equal(recap?.b, battles[1]?.b);
    assert.equal(recap?.players, 100);
  });

  it('keeps the first of two equally close fights', () => {
    const recap = recapFrom({ battles, agg: agg([[50, 50], [50, 50], [90, 10]]) });
    assert.equal(recap?.a, battles[0]?.a);
  });

  it('skips a battle nobody backed, however its seed leans', () => {
    const recap = recapFrom({ battles, agg: agg([[0, 0], [80, 20], [0, 0]]) });
    assert.equal(recap?.a, battles[1]?.a);
  });

  it('is the same for every viewer: the viewer\'s own reads do not enter into it', async () => {
    await seedYesterday();
    const [none, mine, stranger] = await Promise.all([loadPrevious(TODAY), loadPrevious(TODAY, 'alice'), loadPrevious(TODAY, 'stranger')]);
    assert.ok(recapFrom(none));
    assert.deepEqual(recapFrom(mine), recapFrom(none));
    assert.deepEqual(recapFrom(stranger), recapFrom(none));
  });
});

describe('yesterdayStanding', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  it('is where the viewer\'s finished day landed, for someone who played it', async () => {
    await seedYesterday();
    const standing = yesterdayStanding(await loadPrevious(TODAY, 'alice'), TODAY);
    assert.ok(standing);
    assert.equal(standing.beat.players, 13);
    assert.ok(standing.total > 0 && standing.total <= standing.maxTotal);
  });

  it('is nothing without an edition, a play of theirs, or a play that can be read', async () => {
    assert.equal(yesterdayStanding(null, TODAY), null);
    await seedYesterday();
    assert.equal(yesterdayStanding(await loadPrevious(TODAY, 'stranger'), TODAY), null);
    assert.equal(yesterdayStanding(await loadPrevious(TODAY), TODAY), null);
    fake.ops.hSet(resultsKey(YDAY), { alice: 'not json' });
    assert.equal(yesterdayStanding(await loadPrevious(TODAY, 'alice'), TODAY), null);
  });

  it('does not calculate a 0-of-0 standing when the previous snapshot is missing', async () => {
    await seedYesterday();
    fake.ops.del(battlesKey(YDAY));
    const previous = await loadPrevious(TODAY, 'alice');
    assert.equal(previous, null);
    assert.equal(yesterdayStanding(previous, TODAY), null);
  });

  it('is nothing until the day is finalized', async () => {
    await seedYesterday({ finalized: false });
    assert.equal(yesterdayStanding(await loadPrevious(TODAY, 'alice'), TODAY), null);
  });

  it('is nothing from a partial run of the finalizer (far fewer counted than played)', async () => {
    await seedYesterday();
    fake.ops.hSet(scoreDistKey(YDAY), Object.fromEntries(Object.keys(fake.ops.hGetAll(scoreDistKey(YDAY))).map((score) => [score, '0'])));
    assert.equal(yesterdayStanding(await loadPrevious(TODAY, 'alice'), TODAY), null);
  });
});
