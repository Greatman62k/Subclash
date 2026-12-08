import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { createFakeRedis } from './fake-redis';

/**
 * The fake Redis's call log and virtual clock are what the round-trip budgets
 * (round-trip-budget.test.ts) are measured with, so they are tested here: a
 * budget is only as good as the ruler.
 */
const fake = createFakeRedis(10, { virtualClock: true });

describe('fake redis: call log and virtual clock', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  const timed = async (run: () => Promise<unknown>) => {
    const since = fake.clock();
    await run();
    return fake.roundTrips(since);
  };

  it('one call is one round trip, and three in a row are three', async () => {
    assert.equal(await timed(() => redis.get('a')), 1);
    assert.equal(await timed(async () => { await redis.get('a'); await redis.get('b'); await redis.get('c'); }), 3);
  });

  it('calls made side by side overlap: any number at once is still one round trip', async () => {
    assert.equal(await timed(() => Promise.all(Array.from({ length: 50 }, (_, i) => redis.get(`k${i}`)))), 1);
  });

  it('a chain inside a parallel block counts as its own depth, and the deepest chain sets the total', async () => {
    const depth = await timed(() => Promise.all([
      redis.get('a'),
      (async () => { await redis.get('b'); await redis.get('c'); await redis.get('d'); })(),
      (async () => { await redis.get('e'); await redis.get('f'); })(),
    ]));
    assert.equal(depth, 3);
  });

  it('work that starts after a parallel block adds its own depth to it', async () => {
    const depth = await timed(async () => {
      await Promise.all([redis.get('a'), redis.get('b')]);
      await redis.hGetAll('c');
    });
    assert.equal(depth, 2);
  });

  it('logs every call with its name and key, in the order issued', async () => {
    await redis.get('k1');
    await redis.hGet('h1', 'field');
    await Promise.all([redis.hGetAll('h2'), redis.hMGet('h3', ['x'])]);
    assert.deepEqual(fake.callLog.map(({ name, key }) => [name, key]), [
      ['get', 'k1'], ['hGet', 'h1'], ['hGetAll', 'h2'], ['hMGet', 'h3'],
    ]);
    assert.equal(fake.callCount(), 4);
  });

  it('a transaction costs its watch and its exec; the commands queued between are logged but free', async () => {
    const since = fake.clock();
    const tx = await redis.watch('guard');
    await tx.multi();
    await tx.set('a', '1');
    await tx.hSet('h', { f: 'v' });
    await tx.expire('a', 60);
    assert.notEqual(await tx.exec(), null);
    assert.equal(fake.roundTrips(since), 2, 'watch and exec');
    assert.equal(fake.callCount(), 2);
    assert.deepEqual(fake.callLog.map((call) => [call.name, call.queued]), [
      ['watch', false], ['multi', true], ['set', true], ['hSet', true], ['expire', true], ['exec', false],
    ]);
  });

  it('still behaves like Redis: a write to a watched key makes exec fail', async () => {
    const tx = await redis.watch('guard');
    await redis.set('guard', 'changed');
    await tx.multi();
    await tx.set('a', '1');
    assert.equal(await tx.exec(), null);
    assert.equal(fake.ops.get('a'), undefined, 'nothing was applied');
  });

  it('reset clears the log', async () => {
    await redis.get('a');
    fake.reset();
    assert.equal(fake.callLog.length, 0);
    assert.equal(fake.callCount(), 0);
  });

  it('measuring a hundred sequential round trips takes no real time', async () => {
    const started = performance.now();
    const depth = await timed(async () => { for (let i = 0; i < 100; i++) await redis.get('a'); });
    assert.equal(depth, 100);
    assert.ok(performance.now() - started < 500, 'a virtual second is not a real one');
  });

  it('roundTrips needs the virtual clock, rather than reporting a meaningless zero', () => {
    const real = createFakeRedis(1);
    assert.throws(() => real.roundTrips(), /virtualClock/);
  });
});
