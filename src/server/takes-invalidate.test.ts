import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { invalidateTakes } from './core/takes.js';
import { takesKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const POST = 't3_takes';
const generationKey = `takes-generation:${POST}`;

describe('invalidateTakes under simultaneous comments', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  for (const comments of [10, 50, 1000]) {
    it(`never fails when ${comments} comments land at once`, async () => {
      fake.ops.set(takesKey(POST), '[]');
      const results = await Promise.allSettled(Array.from({ length: comments }, () => invalidateTakes(POST)));
      assert.equal(results.filter((r) => r.status === 'rejected').length, 0);
      assert.equal(fake.has(takesKey(POST)), false, 'the cached takes are dropped');
      assert.ok(fake.ops.get(generationKey), 'a new generation is in place');
      assert.ok((fake.ttl(generationKey) ?? 0) > 0);
    });
  }

  it('changes the generation each time, so an older refresh cannot cache', async () => {
    await invalidateTakes(POST);
    const first = fake.ops.get(generationKey);
    await invalidateTakes(POST);
    assert.notEqual(fake.ops.get(generationKey), first);
  });

  it('does not WATCH anything', async () => {
    await Promise.all(Array.from({ length: 20 }, () => invalidateTakes(POST)));
    assert.equal(fake.watchedKeys.size, 0);
  });
});
