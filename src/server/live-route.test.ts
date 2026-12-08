import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeRedis } from './fake-redis';
import type { GameState } from '../shared/game';
import {
  TODAY,
  callRoute,
  crowd,
  freezeTime,
  makeBattles,
  picksFor,
  quietly,
  seedEdition,
  unfreezeTime,
} from './edition-fixtures';

const fake = createFakeRedis(1, { virtualClock: true });
const POST = 't3_live';

before(() => {
  freezeTime();
  fake.install();
});

after(() => {
  fake.restore();
  unfreezeTime();
});

beforeEach(() => fake.reset());

describe('GET /live', () => {
  it('returns only the compact changing fields and recalculates the viewer result', async () => {
    await seedEdition(fake, {
      postId: POST,
      day: TODAY,
      battles: makeBattles(),
      players: [{ username: 'alice', picks: picksFor('ABA') }, ...crowd(4)],
    });

    const reply = await quietly(() => callRoute(POST, 'alice', 'GET', '/live'));
    assert.equal(reply.status, 200);
    const body = reply.body as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ['chartCounts', 'closed', 'mine', 'players', 'postId']);
    assert.equal(body.postId, POST);
    assert.equal(body.closed, false);
    assert.equal(body.players, 5);
    assert.ok(body.mine && typeof body.mine === 'object');
    assert.equal(body.chartCounts, null, 'the crowd chart stays hidden until the viewer places a vote');
    const full = await quietly(() => callRoute(POST, 'alice', 'GET', '/state'));
    assert.deepEqual(body.mine, (full.body as GameState).mine, 'the lean scoring path agrees with the canonical full-state result');
  });

  it('returns chart counts only after this viewer has placed a chart vote', async () => {
    await seedEdition(fake, {
      postId: POST,
      day: TODAY,
      battles: makeBattles(),
      players: [{ username: 'alice', picks: picksFor('ABA') }, { username: 'bob', picks: picksFor('BAB') }],
      chartVotes: { alice: 4 },
    });

    const alice = await quietly(() => callRoute(POST, 'alice', 'GET', '/live?chart=1'));
    const bob = await quietly(() => callRoute(POST, 'bob', 'GET', '/live?chart=1'));
    assert.deepEqual((alice.body as { chartCounts: number[] }).chartCounts, [0, 0, 0, 0, 1, 0, 0, 0, 0]);
    assert.equal((bob.body as { chartCounts: number[] | null }).chartCounts, null, 'a viewer who has not placed cannot see the crowd');
  });

  it('returns closed immediately without reading a final aggregate or chart', async () => {
    await seedEdition(fake, {
      postId: POST,
      day: TODAY,
      players: [{ username: 'alice', picks: picksFor('ABA') }, ...crowd(3)],
      finalized: true,
    });
    const from = fake.callLog.length;

    const reply = await quietly(() => callRoute(POST, 'alice', 'GET', '/live'));
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, { postId: POST, closed: true });
    assert.equal(fake.callLog.slice(from).some((call) => call.name === 'hGetAll' && call.key?.endsWith(':agg')), false);
  });

  it('refuses to expose a deleted edition', async () => {
    await seedEdition(fake, {
      postId: POST,
      day: TODAY,
      players: [{ username: 'alice', picks: picksFor('ABA') }],
      deleted: true,
    });
    const reply = await quietly(() => callRoute(POST, 'alice', 'GET', '/live'));
    assert.equal(reply.status, 503);
    assert.match((reply.body as { message: string }).message, /archived edition/i);
  });

  it('returns 400 when the Reddit post id is absent', async () => {
    const reply = await quietly(() => callRoute(undefined, 'alice', 'GET', '/live'));
    assert.equal(reply.status, 400);
  });
});
