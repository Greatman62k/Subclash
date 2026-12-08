import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GRACE_MS, together } from './together';

const later = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));
const failLater = (ms: number, message: string): Promise<never> =>
  new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms));
const never = (): Promise<never> => new Promise(() => undefined);

/** Collects rejections nobody handled while `run` executes and a moment after. */
const strayRejections = async (run: () => Promise<void>, settleMs = 60): Promise<unknown[]> => {
  const stray: unknown[] = [];
  const onStray = (reason: unknown) => { stray.push(reason); };
  process.on('unhandledRejection', onStray);
  try {
    await run();
    await later(settleMs, null);
  } finally {
    process.off('unhandledRejection', onStray);
  }
  return stray;
};

describe('together', () => {
  it('gives the values in the order the reads were listed, each with its own type', async () => {
    const [n, s, b] = await together([() => later(5, 1), () => later(1, 'two'), () => Promise.resolve(true)]);
    // The assignments below only compile if each position kept its type.
    const total: number = n + 1;
    const text: string = s.toUpperCase();
    const flag: boolean = !b;
    assert.deepEqual([total, text, flag], [2, 'TWO', false]);
  });

  it('takes reads that return a plain value, and keeps null and undefined as they are', async () => {
    const [a, b, c] = await together([() => null, () => undefined, () => later(1, 'x')]);
    assert.deepEqual([a, b, c], [null, undefined, 'x']);
  });

  it('is an empty result for no reads', async () => {
    assert.deepEqual(await together([]), []);
  });

  it('starts every read before any of them has finished', async () => {
    const started: number[] = [];
    await together([
      () => { started.push(0); return later(5, 'a'); },
      () => { started.push(1); return later(5, 'b'); },
      () => { started.push(2); return later(5, 'c'); },
    ]);
    assert.deepEqual(started, [0, 1, 2]);
  });

  it('keeps the original error object, so an error type can still be told apart', async () => {
    class Special extends Error {}
    const special = new Special('x');
    await assert.rejects(() => together([() => Promise.reject(special)]), (error) => error === special);
  });

  describe('when a read fails', () => {
    it('lets the others land within the grace, and then rethrows the first failure in list order', async () => {
      let slowDone = false;
      const slow = () => later(20, 'done').then((value) => { slowDone = true; return value; });
      await assert.rejects(
        () => together([() => failLater(1, 'early failure'), slow], { graceMs: 200 }),
        /early failure/
      );
      assert.equal(slowDone, true, 'a read that was about to land was waited for');
    });

    it('rethrows the first failure in list order, not the first to land, for reads that land within the grace', async () => {
      await assert.rejects(
        () => together(
          [() => failLater(20, 'listed first, lands last'), () => failLater(1, 'listed second, lands first')],
          { graceMs: 200 }
        ),
        /listed first, lands last/
      );
    });

    it('does not wait on a read that is slower than the grace, and does not wait on one that never lands', async () => {
      const startedAt = Date.now();
      await assert.rejects(() => together([() => failLater(1, 'boom'), never, () => later(5_000, 'slow')], { graceMs: 30 }), /boom/);
      const waited = Date.now() - startedAt;
      assert.ok(waited < 500, `answered after ${waited} ms, not after the slow reads`);
    });

    it('answers at the first failure with a grace of 0, once the reads that have already landed are counted', async () => {
      const startedAt = Date.now();
      await assert.rejects(() => together([() => later(5_000, 'slow'), () => failLater(1, 'now')], { graceMs: 0 }), /now/);
      assert.ok(Date.now() - startedAt < 500);
    });

    it('uses a short default grace', async () => {
      assert.ok(DEFAULT_GRACE_MS > 0 && DEFAULT_GRACE_MS <= 500);
      const startedAt = Date.now();
      await assert.rejects(() => together([() => failLater(1, 'boom'), never]), /boom/);
      const waited = Date.now() - startedAt;
      assert.ok(waited >= DEFAULT_GRACE_MS - 50 && waited < DEFAULT_GRACE_MS + 500, `waited ${waited} ms`);
    });

    it('answers at once when the failing read was the last one running', async () => {
      const startedAt = Date.now();
      await assert.rejects(() => together([() => later(1, 'ok'), () => failLater(5, 'last')], { graceMs: 5_000 }), /last/);
      assert.ok(Date.now() - startedAt < 1_000, 'no grace is spent when nothing is left to wait for');
    });

    it('leaves no rejection without a handler, including those of reads dropped after the answer', async () => {
      const stray = await strayRejections(async () => {
        await assert.rejects(
          () => together([() => failLater(1, 'a'), () => failLater(2, 'b'), () => failLater(80, 'dropped, lands after')], { graceMs: 10 }),
          /a/
        );
      }, 150);
      assert.deepEqual(stray, []);
    });

    it('does not resolve or reject twice when a dropped read lands after the answer', async () => {
      let calls = 0;
      const answer = together([() => failLater(1, 'a'), () => later(40, 'late')], { graceMs: 5 });
      answer.then(() => { calls += 1; }, () => { calls += 1; });
      await later(100, null);
      assert.equal(calls, 1);
    });
  });

  describe('a read that throws before it returns a promise', () => {
    it('is that read\'s failure, and the reads started before it have a handler', async () => {
      const boom = new Error('thrown at once');
      const stray = await strayRejections(async () => {
        await assert.rejects(
          () => together([
            () => failLater(5, 'an earlier read that fails later'),
            () => { throw boom; },
          ], { graceMs: 100 }),
          // The earlier read is listed first, so its error wins once it has landed within the grace.
          /an earlier read that fails later/
        );
      });
      assert.deepEqual(stray, []);
    });

    it('is reported as its own error, and the reads listed after it still run', async () => {
      const boom = new Error('thrown at once');
      let after = false;
      await assert.rejects(
        () => together([() => { throw boom; }, () => { after = true; return later(1, 'x'); }]),
        (error) => error === boom
      );
      assert.equal(after, true);
    });

    it('does not leave an earlier read that later fails without a handler', async () => {
      const stray = await strayRejections(async () => {
        await assert.rejects(
          () => together([() => failLater(50, 'earlier, lands after the answer'), () => { throw new Error('sync'); }], { graceMs: 0 }),
          /sync/
        );
      }, 120);
      assert.deepEqual(stray, []);
    });
  });
});
