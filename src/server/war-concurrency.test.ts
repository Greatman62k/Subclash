import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleDef } from './content.js';
import { postDeletedKey } from './core/hive/keys.js';
import { readWar, recordWar, removeWarForPost } from './core/war.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const battle = (a: string, b: string, statA: number, statB: number): BattleDef =>
  ({ a, b, statA, statB } as unknown as BattleDef);
const wins = () => fake.ops.hGetAll('war:wins');
const losses = () => fake.ops.hGetAll('war:losses');

describe('Community War under simultaneous posts', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  for (const posts of [10, 200]) {
    it(`adds up ${posts} posts recorded at once`, async () => {
      const results = await Promise.allSettled(
        Array.from({ length: posts }, (_, i) => recordWar(`t3_p${i}`, [battle('Cats', 'Dogs', 9, 1), battle('Dogs', 'Birds', 5, 2)]))
      );
      assert.equal(results.filter((r) => r.status === 'rejected').length, 0);
      assert.equal(wins()['cats'], String(posts));
      assert.equal(wins()['dogs'], String(posts));
      assert.equal(losses()['dogs'], String(posts));
      assert.equal(losses()['birds'], String(posts));
      assert.equal(fake.ops.hGetAll('war:names')['cats'], 'Cats');
    });
  }

  it('never WATCHes the shared all-time totals when recording', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => recordWar(`t3_p${i}`, [battle('Cats', 'Dogs', 9, 1)])));
    for (const key of ['war:wins', 'war:losses', 'war:names', 'war:icons']) {
      assert.equal(fake.watchedKeys.has(key), false, key);
    }
  });

  it('counts a post recorded twice at the same moment only once', async () => {
    await Promise.all(Array.from({ length: 15 }, () => recordWar('t3_same', [battle('Cats', 'Dogs', 9, 1)])));
    assert.equal(wins()['cats'], '1');
    assert.equal(losses()['dogs'], '1');
  });

  it('records nothing for a deleted post', async () => {
    fake.ops.set(postDeletedKey('t3_gone'), '1');
    await recordWar('t3_gone', [battle('Cats', 'Dogs', 9, 1)]);
    assert.deepEqual(wins(), {});
  });

  it('reverses a post exactly once, even when deleted twice at once', async () => {
    const battles = [battle('Cats', 'Dogs', 9, 1)];
    await Promise.all(Array.from({ length: 5 }, (_, i) => recordWar(`t3_p${i}`, battles)));
    await Promise.all(Array.from({ length: 6 }, () => removeWarForPost('t3_p0', battles)));
    assert.equal(wins()['cats'], '4');
    assert.equal(losses()['dogs'], '4');
  });

  it('drops a community whose only contribution was removed', async () => {
    const battles = [battle('Cats', 'Dogs', 9, 1)];
    await recordWar('t3_only', battles);
    await removeWarForPost('t3_only', battles);
    for (const key of ['war:wins', 'war:losses', 'war:names']) assert.deepEqual(fake.ops.hGetAll(key), {}, key);
    assert.deepEqual(await readWar(), []);
  });

  it('does not touch the totals when a post that was never recorded is removed', async () => {
    await recordWar('t3_kept', [battle('Cats', 'Dogs', 9, 1)]);
    await removeWarForPost('t3_never', [battle('Cats', 'Dogs', 9, 1)]);
    assert.equal(wins()['cats'], '1');
    // ...and a removed post can never be recorded afterwards.
    await recordWar('t3_never', [battle('Cats', 'Dogs', 9, 1)]);
    assert.equal(wins()['cats'], '1');
  });

  it('finishes the tidy-up when a deletion trigger is retried', async () => {
    const battles = [battle('Cats', 'Dogs', 9, 1)];
    await recordWar('t3_x', battles);
    // The decrement committed but the tidy-up never ran.
    fake.ops.hIncrBy('war:wins', 'cats', -1);
    fake.ops.hIncrBy('war:losses', 'dogs', -1);
    fake.ops.set('post:t3_x:war-recorded', 'deleted');
    await removeWarForPost('t3_x', battles);
    assert.deepEqual(wins(), {});
    assert.deepEqual(fake.ops.hGetAll('war:names'), {});
  });

  it('ranks by wins then fewer losses and skips emptied rows', async () => {
    fake.ops.hSet('war:wins', { cats: '3', dogs: '3', ghosts: '0' });
    fake.ops.hSet('war:losses', { cats: '2', dogs: '1', ghosts: '4' });
    const top = await readWar(10);
    assert.deepEqual(top.map((entry) => entry.name), ['dogs', 'cats']);
  });
});
