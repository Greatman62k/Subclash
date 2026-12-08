import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dedupeNames, isNotFoundError, lookupCommunity, reasonFor, takeSlot } from './communities-utils.js';
import type { CounterStore } from './communities-utils.js';

describe('reasonFor', () => {
  it('accepts a public, safe community', () => {
    assert.strictEqual(reasonFor({ type: 'public', isNsfw: false }), null);
  });
  it('rejects NSFW and quarantined communities', () => {
    assert.strictEqual(reasonFor({ type: 'public', isNsfw: true }), 'nsfw');
    assert.strictEqual(reasonFor({ type: 'public', isQuarantined: true }), 'nsfw');
  });
  it('rejects anything that is not public', () => {
    assert.strictEqual(reasonFor({ type: 'private' }), 'private');
    assert.strictEqual(reasonFor({ type: 'restricted' }), 'private');
    assert.strictEqual(reasonFor({}), 'private');
  });
});

describe('dedupeNames', () => {
  it('drops duplicates ignoring case, invalid names and the overflow', () => {
    assert.deepStrictEqual(dedupeNames(['cats', 'CATS', 'no', 'bad name', 'dogs', 'tifu'], 3), ['cats', 'dogs', 'tifu']);
  });
});

describe('isNotFoundError', () => {
  it('is true only for the error Reddit gives when the community does not exist', () => {
    assert.strictEqual(isNotFoundError(new Error('subreddit info not found')), true);
    assert.strictEqual(isNotFoundError(new Error('timeout')), false);
    assert.strictEqual(isNotFoundError(new Error('429 Too Many Requests')), false);
    assert.strictEqual(isNotFoundError(new Error('route not found')), false);
    assert.strictEqual(isNotFoundError('subreddit info not found'), false);
    assert.strictEqual(isNotFoundError(undefined), false);
  });
});

describe('the not-found message', () => {
  // isNotFoundError matches the text Devvit throws, which nothing promises to
  // keep. If an upgrade changes it, a missing community would be read as
  // "unavailable" and the form would show no message for it. This fails first.
  it('is still what the installed Devvit throws for a missing community', () => {
    const source = readFileSync(
      join(process.cwd(), 'node_modules/@devvit/reddit/models/Subreddit.js'),
      'utf8'
    );
    const start = source.indexOf('export async function getSubredditInfoByName(');
    assert.ok(start >= 0, 'getSubredditInfoByName moved: re-check how a missing community is reported');
    const next = source.indexOf('export ', start + 10);
    const body = source.slice(start, next < 0 ? undefined : next);
    const thrown = /throw new Error\('([^']+)'\)/.exec(body)?.[1];
    assert.ok(thrown, 'getSubredditInfoByName no longer throws a plain Error: re-check isNotFoundError');
    assert.strictEqual(isNotFoundError(new Error(thrown)), true, `Devvit now says "${thrown}"`);
  });
});

describe('lookupCommunity', () => {
  const quiet = async (run: () => Promise<unknown>) => {
    const original = console.error;
    console.error = () => undefined;
    try {
      return await run();
    } finally {
      console.error = original;
    }
  };

  it('says not_found only when Reddit says the community does not exist', async () => {
    const result = await lookupCommunity('nosuchsub', async () => {
      throw new Error('subreddit info not found');
    });
    assert.deepStrictEqual(result, { name: 'nosuchsub', ok: false, reason: 'not_found' });
  });

  it('says unavailable, not not_found, when the read fails for any other reason', async () => {
    for (const message of ['fetch failed', 'deadline exceeded', '503', 'rate limited']) {
      const result = await quiet(() =>
        lookupCommunity('cats', async () => {
          throw new Error(message);
        })
      );
      assert.strictEqual(result, 'unavailable');
    }
  });

  it('answers from what Reddit says about a community that exists', async () => {
    assert.deepStrictEqual(await lookupCommunity('cats', async () => ({ name: 'Cats', type: 'public' })), { name: 'Cats', ok: true });
    assert.deepStrictEqual(await lookupCommunity('cats', async () => ({ type: 'public' })), { name: 'cats', ok: true });
    assert.deepStrictEqual(await lookupCommunity('x_sub', async () => ({ name: 'x_sub', type: 'private' })), {
      name: 'x_sub',
      ok: false,
      reason: 'private',
    });
    assert.deepStrictEqual(await lookupCommunity('x_sub', async () => ({ type: 'public', isNsfw: true })), {
      name: 'x_sub',
      ok: false,
      reason: 'nsfw',
    });
  });
});

describe('takeSlot (the per-player rate limit)', () => {
  /** An in-memory store with a clock, so expiry can be tested. */
  const fakeStore = () => {
    let now = 0;
    const values = new Map<string, number>();
    const expires = new Map<string, number>();
    const alive = (key: string): boolean => {
      const at = expires.get(key);
      if (at !== undefined && at <= now) {
        values.delete(key);
        expires.delete(key);
      }
      return values.has(key);
    };
    const calls = { expire: 0 };
    let failNextExpire = false;
    const store: CounterStore = {
      incrBy: async (key, by) => {
        alive(key);
        const next = (values.get(key) ?? 0) + by;
        values.set(key, next);
        return next;
      },
      expire: async (key, seconds) => {
        calls.expire += 1;
        if (failNextExpire) {
          failNextExpire = false;
          throw new Error('crashed before the expiry was set');
        }
        if (alive(key)) expires.set(key, now + seconds);
      },
      expireTime: async (key) => (alive(key) ? (expires.get(key) ?? -1) : -2),
    };
    return {
      store,
      calls,
      advance: (seconds: number) => {
        now += seconds;
      },
      failNextExpire: () => {
        failNextExpire = true;
      },
      seed: (key: string, count: number) => values.set(key, count),
      hasExpiry: (key: string) => alive(key) && expires.has(key),
      has: (key: string) => alive(key),
    };
  };

  it('allows the limit, refuses the next, and starts over after the window', async () => {
    const f = fakeStore();
    for (let i = 0; i < 3; i++) assert.strictEqual(await takeSlot(f.store, 'k', 3, 60), true);
    assert.strictEqual(await takeSlot(f.store, 'k', 3, 60), false);
    f.advance(61);
    assert.strictEqual(await takeSlot(f.store, 'k', 3, 60), true);
  });

  it('keeps the window fixed: later calls do not push the expiry out', async () => {
    const f = fakeStore();
    await takeSlot(f.store, 'k', 100, 60);
    f.advance(40);
    await takeSlot(f.store, 'k', 100, 60);
    assert.strictEqual(f.calls.expire, 1);
    f.advance(21); // 61s since the first call
    assert.strictEqual(f.has('k'), false);
  });

  it('a crash between the increment and the expiry does not leave a counter that never expires', async () => {
    const f = fakeStore();
    f.failNextExpire();
    await assert.rejects(takeSlot(f.store, 'k', 3, 60));
    assert.strictEqual(f.has('k'), true);
    assert.strictEqual(f.hasExpiry('k'), false);
    // The next call finds no expiry and sets one.
    assert.strictEqual(await takeSlot(f.store, 'k', 3, 60), true);
    assert.strictEqual(f.hasExpiry('k'), true);
    f.advance(61);
    assert.strictEqual(f.has('k'), false);
  });

  it('heals a counter an earlier version left with no expiry, even one already over the limit', async () => {
    const f = fakeStore();
    f.seed('k', 57);
    assert.strictEqual(await takeSlot(f.store, 'k', 20, 60), false);
    assert.strictEqual(f.hasExpiry('k'), true);
    f.advance(61);
    assert.strictEqual(await takeSlot(f.store, 'k', 20, 60), true);
  });
});
