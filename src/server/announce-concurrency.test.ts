import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { claimRecap, finishRecap, queuePendingRecap, recapGuardKey } from './core/announce.js';
import { postDeletedKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const ROOT = 't1_root' as never;

describe('recap state for many editions at once', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  it('queues, claims and finishes 100 editions at the same moment', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `t3_e${i}`);
    const queued = await Promise.allSettled(ids.map((id, i) => queuePendingRecap(id, i + 1)));
    assert.equal(queued.filter((r) => r.status === 'rejected').length, 0);
    assert.equal(Object.keys(fake.ops.hGetAll('recap:pending')).length, 100);

    const claims = await Promise.allSettled(ids.map((id, i) => claimRecap(id, i + 1, ROOT)));
    assert.ok(claims.every((r) => r.status === 'fulfilled' && r.value === true));

    const finished = await Promise.allSettled(ids.map((id, i) => finishRecap(id, i + 1, '1')));
    assert.ok(finished.every((r) => r.status === 'fulfilled' && r.value === true));
    assert.deepEqual(fake.ops.hGetAll('recap:pending'), {});
    assert.equal(Object.values(fake.ops.hGetAll('announced')).filter((v) => v === '1').length, 100);
  });

  it('lets only one of several simultaneous workers claim the same recap', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => claimRecap('t3_one', 1, ROOT)));
    assert.equal(results.filter(Boolean).length, 1);
  });

  it('never WATCHes the shared pending or announced hashes', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => queuePendingRecap(`t3_e${i}`, i + 1)));
    await Promise.all(Array.from({ length: 20 }, (_, i) => claimRecap(`t3_e${i}`, i + 1, ROOT)));
    await Promise.all(Array.from({ length: 20 }, (_, i) => finishRecap(`t3_e${i}`, i + 1, '1')));
    assert.equal(fake.watchedKeys.has('recap:pending'), false);
    assert.equal(fake.watchedKeys.has('announced'), false);
    assert.equal(fake.watchedKeys.has(recapGuardKey('t3_e0')), true);
  });

  it('refuses to queue or claim a deleted edition and clears its queue entry', async () => {
    fake.ops.hSet('recap:pending', { '5': 't3_dead' });
    fake.ops.set(postDeletedKey('t3_dead'), '1');
    assert.equal(await queuePendingRecap('t3_dead', 5), false);
    assert.equal(await claimRecap('t3_dead', 5, ROOT), false);
    assert.equal(await finishRecap('t3_dead', 5, '1'), false);
    assert.deepEqual(fake.ops.hGetAll('recap:pending'), {});
    assert.equal(fake.ops.hGet('announced', 't3_dead'), undefined);
  });
});
