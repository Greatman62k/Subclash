import { describe, it, before, after, beforeEach, mock } from 'node:test';
import { redis } from '@devvit/web/server';
import assert from 'node:assert/strict';
import { createFakeRedis } from './fake-redis';
import {
  TODAY, callRoute, crowd, freezeTime, makeBattles, picksFor, quietly, seedEdition, unfreezeTime,
} from './edition-fixtures';
import type { PlayerSeed } from './edition-fixtures';
import { finalizePost } from './core/finalize';
import { FINALIZE_BATCH_SIZE } from './finalize-utils';
import { resetPreviousMemoForTests } from './core/hive/previous';
import { aggKey, pitchedKey } from './core/hive/keys';
import { DEFAULT_GRACE_MS } from './core/together';

/**
 * Round-trip budgets: what each request costs in Redis, committed, so that a
 * change that makes a hot path slower fails, and a change that makes it faster
 * has to say so (and then cannot quietly slide back).
 *
 * Four numbers per request, all measured on the fake Redis's virtual clock at
 * 10 ms per call (see fake-redis.ts for the cost model):
 *
 * - calls:   Redis round trips made. Load on Redis, and the rate limit's currency.
 * - depth:   round trips in sequence, the longest chain. This is the latency a
 *            player waits: side-by-side calls (Promise.all) count once.
 * - repeats: reads of a key that was already read in the same request. Work
 *            that a shared read would not do twice.
 * - peak:    the most calls on the wire at the same moment. Starting reads
 *            together lowers depth and raises this, so it is pinned too: a
 *            request that bursts harder on Redis has to say so.
 *
 * A budget is exact, not a ceiling. Over it fails (a regression). Under it
 * also fails, with the new number to put in: that is how a gain is recorded and
 * locked in. The batches that are meant to lower these (central loader, shared
 * reads, a lean live endpoint) lower the numbers in the same commit as the code.
 *
 * Measured cold: the all-time war's cache is the only thing warmed first, as it
 * is on a running app (it is rebuilt at most once a minute for everyone). Any
 * cache a later batch adds inside the server must be cleared before each
 * measurement here, or the numbers would measure the cache, not the request.
 */
const LATENCY_MS = 10;
const fake = createFakeRedis(LATENCY_MS, { virtualClock: true });
const TODAY_POST = 't3_today';
const YDAY_POST = 't3_yday';

const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };
/** Today's crowd: p01 is left out, so p01 played yesterday and has not played today. */
const todaysPlayers = [...crowd(12).filter((player) => player.username !== 'p01'), alice];

const seedYesterday = () =>
  seedEdition(fake, {
    postId: YDAY_POST, day: TODAY - 1, battles: makeBattles('y'),
    players: [...crowd(12), { username: 'alice', picks: picksFor('BAB'), streak: 2 }], finalized: true,
  });
const seedLive = async () => { await seedYesterday(); await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: todaysPlayers }); };
const seedFinalized = async () => { await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: todaysPlayers, finalized: true }); };

type Cost = { calls: number; depth: number; repeats: number; peak: number };
type Scenario = {
  name: string;
  seed: () => Promise<void>;
  request: { user: string | undefined; method: 'GET' | 'POST'; path: string; body?: unknown };
  budget: Cost;
};

const READS = new Set(['get', 'hGet', 'hGetAll', 'hMGet']);

const measure = async (scenario: Scenario): Promise<Cost> => {
  fake.reset();
  resetPreviousMemoForTests();
  await scenario.seed();
  // Warm the all-time war's cache, as every running app has it warm, then start counting.
  await quietly(() => callRoute(TODAY_POST, undefined, 'GET', '/state'));
  // The warm-up is only for the all-time war; measure this request with a cold previous-edition memo.
  resetPreviousMemoForTests();
  const from = fake.callLog.length;
  const since = fake.clock();
  const { user, method, path, body } = scenario.request;
  const reply = await quietly(() => callRoute(TODAY_POST, user, method, path, body));
  assert.equal(reply.status, 200, `${scenario.name}: ${JSON.stringify(reply.body)}`);
  const log = fake.callLog.slice(from);
  const reads = new Map<string, number>();
  for (const call of log) if (READS.has(call.name) && call.key) reads.set(call.key, (reads.get(call.key) ?? 0) + 1);
  return {
    calls: log.filter((call) => !call.queued).length,
    depth: fake.roundTrips(since),
    repeats: [...reads.values()].reduce((sum, n) => sum + Math.max(0, n - 1), 0),
    peak: fake.peakInFlight(from),
  };
};

const SCENARIOS: Scenario[] = [
  {
    name: 'GET /state, a player\'s finished result on a live edition (the 15-second poll)',
    seed: seedLive,
    request: { user: 'alice', method: 'GET', path: '/state' },
    budget: { calls: 26, depth: 5, repeats: 1, peak: 12 },
  },
  {
    name: 'GET /state, a newcomer on a live edition',
    seed: seedLive,
    request: { user: 'bob', method: 'GET', path: '/state' },
    budget: { calls: 23, depth: 5, repeats: 1, peak: 12 },
  },
  {
    name: "GET /live, a player's finished result on a live edition (the compact poll)",
    seed: seedLive,
    request: { user: 'alice', method: 'GET', path: '/live' },
    budget: { calls: 7, depth: 2, repeats: 0, peak: 6 },
  },
  {
    name: 'GET /state, a player on an edition that is closed and finalized',
    seed: seedFinalized,
    request: { user: 'alice', method: 'GET', path: '/state' },
    budget: { calls: 21, depth: 4, repeats: 0, peak: 12 },
  },
  {
    name: 'GET /state, someone who never played, on a closed and finalized edition',
    seed: seedFinalized,
    request: { user: 'bob', method: 'GET', path: '/state' },
    budget: { calls: 16, depth: 2, repeats: 0, peak: 12 },
  },
  {
    name: 'GET /summary, a player',
    seed: seedLive,
    request: { user: 'alice', method: 'GET', path: '/summary' },
    budget: { calls: 21, depth: 5, repeats: 1, peak: 9 },
  },
  {
    name: 'GET /summary, a new visitor',
    seed: seedLive,
    request: { user: 'bob', method: 'GET', path: '/summary' },
    budget: { calls: 23, depth: 5, repeats: 1, peak: 9 },
  },
  {
    name: 'GET /summary, someone who played yesterday but not today',
    seed: seedLive,
    request: { user: 'p01', method: 'GET', path: '/summary' },
    budget: { calls: 24, depth: 5, repeats: 1, peak: 9 },
  },
  {
    name: 'POST /play, a first play',
    seed: seedLive,
    request: { user: 'bob', method: 'POST', path: '/play', body: { picks: picksFor('ABA') } },
    budget: { calls: 38, depth: 12, repeats: 9, peak: 12 },
  },
  {
    name: 'POST /chart, placing a square',
    seed: seedLive,
    request: { user: 'alice', method: 'POST', path: '/chart', body: { cell: 4 } },
    budget: { calls: 43, depth: 11, repeats: 16, peak: 12 },
  },
];

describe('round-trip budgets', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  for (const scenario of SCENARIOS) {
    it(scenario.name, async (t) => {
      const cost = await measure(scenario);
      t.diagnostic(`${cost.calls} calls, ${cost.depth} deep, ${cost.repeats} repeated reads, ${cost.peak} at peak`);
      for (const metric of ['calls', 'depth', 'repeats', 'peak'] as const) {
        const actual = cost[metric];
        const budget = scenario.budget[metric];
        assert.ok(actual <= budget, `${metric}: ${actual}, over the budget of ${budget}. The change made this request more expensive.`);
        assert.ok(
          actual >= budget,
          `${metric}: ${actual}, under the budget of ${budget}. An improvement: set the budget for "${scenario.name}" to ${actual} so it cannot slide back.`
        );
      }
    });
  }
});

/**
 * What a request that fails costs. The edition's reads and the viewer's own
 * reads start together (core/edition.ts), which is what keeps a good request
 * to two rounds. The price is paid by a request for an edition that turns out
 * to be deleted or unavailable: the viewer's reads were already on their way,
 * so they are spent for nothing. Asking for the deleted flag first would spend
 * none of them, and would put one more round in front of every good request.
 *
 * What is pinned here is that price: the calls are bounded to the first round
 * (nothing later starts), the request is no deeper than the edition's own
 * round, and it is the same 503 as before. A change that spends more on a
 * failing request, or that starts a later round for one, fails here.
 */
describe('a request for a deleted edition', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  const FAILURES = [
    { path: '/state', user: 'alice', budget: { calls: 12, depth: 1, peak: 12 } },
    { path: '/summary', user: 'alice', budget: { calls: 9, depth: 1, peak: 9 } },
  ];

  for (const { path, user, budget } of FAILURES) {
    it(`GET ${path} costs ${budget.calls} calls in ${budget.depth} round, and answers 503`, async (t) => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: todaysPlayers, deleted: true });
      // Warm the all-time war's cache, as every running app has it warm (it lives in Redis, so no reset after this).
      await quietly(() => callRoute(TODAY_POST, undefined, 'GET', '/state'));
      const from = fake.callLog.length;
      const since = fake.clock();
      const reply = await quietly(() => callRoute(TODAY_POST, user, 'GET', path));
      assert.equal(reply.status, 503, JSON.stringify(reply.body));
      const log = fake.callLog.slice(from);
      const cost = {
        calls: log.filter((call) => !call.queued).length,
        depth: fake.roundTrips(since),
        peak: fake.peakInFlight(from),
      };
      t.diagnostic(`${cost.calls} calls, ${cost.depth} deep, ${cost.peak} at peak`);
      assert.deepEqual(cost, budget);
      // Nothing after the first round: no counts, no migration, no recap.
      assert.equal(log.some((call) => call.name === 'hGetAll' && call.key === aggKey(TODAY_POST)), false);
      assert.equal(log.some((call) => call.name === 'watch'), false);
    });
  }

  it('GET /state still answers 503 within the grace when one of the viewer\'s reads never lands', async () => {
    await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: todaysPlayers, deleted: true });
    await quietly(() => callRoute(TODAY_POST, undefined, 'GET', '/state'));
    const real = redis.hGet.bind(redis);
    const stuck = mock.method(redis, 'hGet', (key: string, field: string) =>
      key === pitchedKey(TODAY_POST) ? new Promise<never>(() => undefined) : real(key, field)
    );
    try {
      // Date is frozen in this file, so the wait is timed on the performance clock.
      const startedAt = performance.now();
      const reply = await quietly(() => callRoute(TODAY_POST, 'alice', 'GET', '/state'));
      const waited = performance.now() - startedAt;
      assert.equal(stuck.mock.callCount() > 0, true, 'the stuck read was started');
      assert.equal(reply.status, 503);
      assert.ok(waited < DEFAULT_GRACE_MS + 1_000, `answered after ${waited} ms: held by the stuck read`);
    } finally {
      stuck.mock.restore();
    }
  });
});

describe('finalize throughput', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  // Finalize is judged on its own clock: 5 ms a call, a 400-player edition, the whole run.
  // (A real run is cut into 12-second slices by the scheduler; the clock here is virtual, so
  // one call finishes it, and the time it took is what a slice would have bought.)
  const PLAYERS = 400;
  // peak: the most calls on the wire at once. A batch is FINALIZE_BATCH_SIZE players and each
  // player's three reads go out together, so it is 3 x the batch. (The page-level hMGet and the
  // hScan before each batch run on their own, so they never add to it.) The batch is 50 until real
  // Redis latency has been seen; at 100 this measured 155 ms, 2027 calls and a peak of 300.
  const BUDGET = { virtualMs: 290, calls: 2046, peak: 150 };
  // Devvit allows 40,000 commands a second per installation, shared with live traffic. At this
  // test's 5 ms a call, finalize must stay under half of that; the rate rises as Redis gets faster.
  const DEVVIT_CALLS_PER_SECOND = 40_000;

  it(`scores ${PLAYERS} players within its budget`, async (t) => {
    const slow = createFakeRedis(5, { virtualClock: true });
    fake.restore();
    slow.install();
    try {
      const players = Array.from({ length: PLAYERS }, (_, i) => ({
        username: `u${String(i).padStart(3, '0')}`,
        picks: picksFor(['AAA', 'ABA', 'BBB', 'BAB'][i % 4] ?? 'AAA', 20 + (i % 60)),
        streak: 1 + (i % 5),
      }));
      await seedEdition(slow, { postId: 't3_big', day: TODAY, players, skipWar: true });
      const from = slow.callLog.length;
      const since = slow.clock();
      const status = await finalizePost('t3_big', TODAY);
      assert.equal(status, 'finalized');
      const virtualMs = slow.clock() - since;
      const peak = slow.peakInFlight(from);
      const calls = slow.callLog.slice(from).filter((call) => !call.queued).length;
      t.diagnostic(`${PLAYERS} players in ${virtualMs} ms of round trips: ${(PLAYERS / (virtualMs / 1000)).toFixed(0)} players/s, ${calls} calls, at most ${peak} on the wire at once`);
      const callsPerSecond = calls / (virtualMs / 1000);
      t.diagnostic(`${Math.round(callsPerSecond)} calls/s at 5 ms a call; it would reach Devvit's ${DEVVIT_CALLS_PER_SECOND}/s if a call took ${(5 * callsPerSecond / DEVVIT_CALLS_PER_SECOND).toFixed(2)} ms`);
      assert.ok(callsPerSecond <= DEVVIT_CALLS_PER_SECOND / 2, `rate: ${Math.round(callsPerSecond)} calls/s at 5 ms a call, over half of Devvit's limit`);
      assert.ok(peak <= 3 * FINALIZE_BATCH_SIZE, `burst: ${peak} calls at once, more than three per player of a batch`);
      assert.ok(peak <= BUDGET.peak, `burst: ${peak} calls at once, over the budget of ${BUDGET.peak}`);
      assert.ok(peak >= BUDGET.peak, `burst: ${peak} calls at once, under the budget of ${BUDGET.peak}. An improvement: set the budget to ${peak}.`);
      assert.ok(virtualMs <= BUDGET.virtualMs, `time: ${virtualMs} ms, over the budget of ${BUDGET.virtualMs} ms`);
      assert.ok(virtualMs >= BUDGET.virtualMs, `time: ${virtualMs} ms, under the budget of ${BUDGET.virtualMs} ms. An improvement: set the budget to ${virtualMs}.`);
      assert.ok(calls <= BUDGET.calls, `calls: ${calls}, over the budget of ${BUDGET.calls}`);
      assert.ok(calls >= BUDGET.calls, `calls: ${calls}, under the budget of ${BUDGET.calls}. An improvement: set the budget to ${calls}.`);
    } finally {
      slow.restore();
      fake.install();
    }
  });
});
