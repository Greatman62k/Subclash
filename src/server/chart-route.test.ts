import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeRedis } from './fake-redis';
import {
  TODAY, callRoute, crowd, freezeTime, picksFor, quietly, seedEdition, unfreezeTime,
} from './edition-fixtures';
import type { PlayerSeed } from './edition-fixtures';
import { aggKey, battlesKey, chartCountsKey, POST_DATA_TTL_SECONDS, TEST_POST_TTL_SECONDS } from './core/hive';

/**
 * How POST /chart goes about its work. What it answers is pinned by the
 * game-routes characterization; this pins the shape: it used to build the
 * player's whole state twice (once to see whether a vote was allowed, once for
 * the reply). Now the check is light, and the state is built once, for the reply.
 */
const fake = createFakeRedis(1, { virtualClock: true });
const POST = 't3_today';
const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };

const vote = (user: string, cell: unknown) => quietly(() => callRoute(POST, user, 'POST', '/chart', { cell }));
const seed = (players: PlayerSeed[], extra: Partial<Parameters<typeof seedEdition>[1]> = {}) =>
  seedEdition(fake, { postId: POST, day: TODAY, players, ...extra });
/** Reads of the crowd's counts since the request began: one per state built. */
const aggregateReads = (from: number) =>
  fake.callLog.slice(from).filter((call) => call.name === 'hGetAll' && call.key === aggKey(POST)).length;

describe('POST /chart', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  it('builds the player\'s state once, for the reply', async () => {
    await seed([...crowd(6), alice]);
    const from = fake.callLog.length;
    const reply = await vote('alice', 4);
    assert.equal(reply.status, 200);
    assert.equal(aggregateReads(from), 1);
  });

  it('a vote that is refused for want of a play builds no state at all', async () => {
    await seed(crowd(6));
    const from = fake.callLog.length;
    const reply = await vote('bob', 4);
    assert.equal(reply.status, 400);
    assert.equal(aggregateReads(from), 0);
    assert.equal(fake.has(chartCountsKey(POST)), false);
  });

  it('a vote for a day with no chart builds no state either', async () => {
    const battles = (await seed([...crowd(6), alice])).map((battle) => ({ ...battle, kind: 'trending' as const }));
    fake.ops.set(battlesKey(POST), JSON.stringify(battles));
    const from = fake.callLog.length;
    const reply = await vote('alice', 4);
    assert.equal(reply.status, 400);
    assert.equal(aggregateReads(from), 0);
  });

  it('keeps the counts of a normal edition for the post-data lifetime', async () => {
    await seed([...crowd(6), alice]);
    assert.equal((await vote('alice', 4)).status, 200);
    assert.equal(fake.ttl(chartCountsKey(POST)), POST_DATA_TTL_SECONDS);
  });

  it('keeps the counts of a moderator test edition for the test lifetime: the test flag the vote was given is the real one', async () => {
    // Only the counts tell the two apart (a vote's own lifetime is 30 days either way), so they are what is checked.
    await seed([...crowd(6), alice], { test: true });
    assert.equal((await vote('alice', 4)).status, 200);
    assert.equal(fake.ttl(chartCountsKey(POST)), TEST_POST_TTL_SECONDS);
    assert.notEqual(TEST_POST_TTL_SECONDS, POST_DATA_TTL_SECONDS, 'the two lifetimes must differ for this to mean anything');
  });
});
