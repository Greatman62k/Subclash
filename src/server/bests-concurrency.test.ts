import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { recordBestsForDay } from './core/bests.js';
import { redis } from '@devvit/web/server';
import { bestKey, finalizedUsersKey, postDeletedKey, scoreDistKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const POST = 't3_finalize';

describe('recordBestsForDay with a whole finalize batch at once', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  for (const players of [5, 20, 200]) {
    it(`finalizes ${players} players at once`, async () => {
      const results = await Promise.allSettled(
        Array.from({ length: players }, (_, i) => recordBestsForDay(POST, `p${i}`, 10 + i, 1, false))
      );
      const failed = results.filter((r) => r.status === 'rejected').length;
      const marked = Object.keys(fake.ops.hGetAll(finalizedUsersKey(POST))).length;
      console.log(`${players} players: ${players - failed} ok, ${failed} failed, ${marked} marked`);
      assert.equal(failed, 0);
      assert.equal(marked, players);
      assert.equal(fake.ops.hGetAll(bestKey('p0'))['day'], '10');
    });
  }

  it('does not WATCH the shared finalized-users hash', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => recordBestsForDay(POST, `p${i}`, 5, 1, false)));
    assert.equal(fake.watchedKeys.has(finalizedUsersKey(POST)), false);
  });

  it('scores the same player once when visited twice at the same moment', async () => {
    await Promise.all(Array.from({ length: 10 }, () => recordBestsForDay(POST, 'solo', 7, 2, false)));
    const best = fake.ops.hGetAll(bestKey('solo'));
    assert.equal(best['day'], '7');
    assert.equal(Object.keys(fake.ops.hGetAll(finalizedUsersKey(POST))).length, 1);
  });
});

describe('recordBestsForDay reads together, after WATCH', () => {
  const LATENCY = 5;
  const slow = createFakeRedis(LATENCY, { virtualClock: true });
  const real = redis as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  let undo: (() => void) | undefined;

  /** Runs `hook` once, right after the player's bests hash has been read: after every read, before EXEC. */
  const afterBestsRead = (username: string, hook: () => void) => {
    const original = real['hGetAll'] as (...args: unknown[]) => Promise<unknown>;
    let fired = false;
    real['hGetAll'] = async (...args: unknown[]) => {
      const result = await original(...args);
      if (!fired && args[0] === bestKey(username)) {
        fired = true;
        hook();
      }
      return result;
    };
    undo = () => { real['hGetAll'] = original; };
  };

  before(() => slow.install());
  after(() => slow.restore());
  beforeEach(() => slow.reset());
  afterEach(() => { undo?.(); undo = undefined; });

  const depthOf = async (run: () => Promise<unknown>): Promise<number> => {
    const since = slow.clock();
    await run();
    return slow.roundTrips(since);
  };

  it('costs three round trips for a player who is scored: WATCH, the reads together, EXEC', async () => {
    assert.equal(await depthOf(() => recordBestsForDay(POST, 'ann', 100, 1, false)), 3);
    assert.equal(slow.ops.hGetAll(finalizedUsersKey(POST))['ann'], '1');
  });

  it('costs three round trips for a player already scored, and writes nothing', async () => {
    await recordBestsForDay(POST, 'ann', 100, 1, false);
    const before = slow.callLog.length;
    assert.equal(await depthOf(() => recordBestsForDay(POST, 'ann', 100, 1, false)), 3);
    assert.equal(slow.callLog.slice(before).some((call) => call.queued), false, 'no transaction was queued');
  });

  it('issues the deleted check, the marker check and the bests read together, after WATCH has answered', async () => {
    await recordBestsForDay(POST, 'ann', 100, 1, false);
    const calls = slow.callLog.filter((call) => !call.queued);
    const watch = calls.find((call) => call.name === 'watch');
    const reads = calls.filter((call) => ['get', 'hGet', 'hGetAll'].includes(call.name));
    assert.ok(watch);
    assert.deepStrictEqual(reads.map((call) => call.name).sort(), ['get', 'hGet', 'hGetAll']);
    assert.ok(reads.every((call) => call.at === reads[0]?.at), 'all three start at the same moment');
    assert.ok((reads[0]?.at ?? 0) >= watch.at + LATENCY, 'and only once WATCH has answered');
  });

  it('writes nothing for a deleted edition', async () => {
    slow.ops.set(postDeletedKey(POST), '1');
    await recordBestsForDay(POST, 'ann', 100, 1, false);
    assert.equal(slow.has(bestKey('ann')), false);
    assert.equal(slow.has(finalizedUsersKey(POST)), false);
    assert.equal(slow.has(scoreDistKey(POST)), false);
  });

  it('writes nothing when the edition is deleted after the reads but before EXEC', async () => {
    afterBestsRead('ann', () => slow.ops.set(postDeletedKey(POST), '1'));
    await recordBestsForDay(POST, 'ann', 100, 1, false);
    assert.equal(slow.callLog.filter((call) => call.name === 'watch').length, 2, 'EXEC failed once, so it went round again');
    assert.equal(slow.has(bestKey('ann')), false);
    assert.equal(slow.has(finalizedUsersKey(POST)), false);
    assert.equal(slow.has(scoreDistKey(POST)), false);
  });

  it('counts a player once when another visit finishes them after the reads but before EXEC', async () => {
    const key = bestKey('ann');
    afterBestsRead('ann', () => {
      // The rival's whole commit: bests and XP, the marker, the score count.
      slow.ops.hSet(key, { day: '200', streak: '1', perfect: '0', xp: '50' });
      slow.ops.hSet(finalizedUsersKey(POST), { ann: '1' });
      slow.ops.hIncrBy(scoreDistKey(POST), '200', 1);
    });
    const result = await recordBestsForDay(POST, 'ann', 40, 1, false);
    assert.equal(result.day, 200, 'answers with what the rival wrote, not with its own numbers');
    assert.deepStrictEqual(
      { day: slow.ops.hGetAll(key)['day'], xp: slow.ops.hGetAll(key)['xp'] },
      { day: '200', xp: '50' },
      'bests and XP are the rival\'s, nothing was added on top'
    );
    assert.deepStrictEqual(slow.ops.hGetAll(scoreDistKey(POST)), { '200': '1' }, 'one count, not two');
  });

  it('still scores a whole batch once each, with the reads together', async () => {
    const players = Array.from({ length: 100 }, (_, i) => `q${i}`);
    await Promise.all(players.map((name) => recordBestsForDay(POST, name, 50, 1, false)));
    assert.equal(Object.keys(slow.ops.hGetAll(finalizedUsersKey(POST))).length, 100);
    assert.equal(slow.ops.hGetAll(scoreDistKey(POST))['50'], '100');
  });
});
