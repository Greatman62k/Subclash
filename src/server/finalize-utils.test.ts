import { describe, it } from 'node:test';
import assert from 'node:assert';
import { FINALIZE_BUDGET_MS, parseScanCursor, runInPages } from './finalize-utils.js';
import type { ScanPage } from './finalize-utils.js';

const name = (i: number): string => `p${String(i).padStart(3, '0')}`;

/** A fake scan over `count` entries, `size` a page, cursor = position, 0 when done. */
const scanOf = (count: number, size: number) => async (cursor: number): Promise<ScanPage> => {
  const entries = Array.from({ length: Math.min(size, Math.max(0, count - cursor)) }, (_, i) => [name(cursor + i), 'x'] as const);
  return { cursor: cursor + size >= count ? 0 : cursor + size, entries };
};

describe('parseScanCursor', () => {
  it('reads a saved whole number', () => {
    assert.strictEqual(parseScanCursor('40'), 40);
    assert.strictEqual(parseScanCursor('0'), 0);
  });

  it('means "from the start" for anything else, including an old username cursor', () => {
    for (const raw of [null, undefined, '', 'user010', '-5', '4.5', '1e3', ' 7', '99999999999999999999']) {
      assert.strictEqual(parseScanCursor(raw), 0, String(raw));
    }
  });
});

describe('runInPages', () => {
  /** A clock that moves forward by `step` for every page saved. */
  const harness = (options: { step?: number; abortAfter?: number } = {}) => {
    let clock = 0;
    const handled: string[] = [];
    const saved: number[] = [];
    let checks = 0;
    return {
      handled,
      saved,
      options: (count: number, deadline: number, extra: { cursor?: number; size?: number; batchSize?: number } = {}) => ({
        cursor: extra.cursor ?? 0,
        readPage: scanOf(count, extra.size ?? 5),
        batchSize: extra.batchSize ?? 5,
        deadline,
        now: () => clock,
        handle: async ([entry]: readonly [string, string]) => {
          handled.push(entry);
        },
        saved: async (cursor: number) => {
          saved.push(cursor);
          clock += options.step ?? 0;
        },
        abort: async () => {
          checks++;
          return options.abortAfter !== undefined && checks > options.abortAfter;
        },
      }),
    };
  };

  it('handles everyone and saves the place after every page but the last', async () => {
    const h = harness();
    const outcome = await runInPages(h.options(12, Infinity));
    assert.strictEqual(outcome, 'finished');
    assert.deepStrictEqual(h.handled, Array.from({ length: 12 }, (_, i) => name(i)));
    assert.deepStrictEqual(h.saved, [5, 10], 'the last page ends the scan, so there is nothing to continue from');
  });

  it('stops between pages when the time is up, and says so', async () => {
    const h = harness({ step: 10 });
    const outcome = await runInPages(h.options(20, 25));
    assert.strictEqual(outcome, 'out-of-time');
    // Pages at clock 0, 10, 20 start; the one at 30 does not.
    assert.deepStrictEqual(h.saved, [5, 10, 15]);
    assert.strictEqual(h.handled.length, 15);
  });

  it('always reads one page, even when the time was already spent', async () => {
    const h = harness({ step: 1 });
    const outcome = await runInPages(h.options(20, -1));
    assert.strictEqual(outcome, 'out-of-time');
    assert.deepStrictEqual(h.saved, [5]);
    assert.strictEqual(h.handled.length, 5);
  });

  it('is finished, not out of time, when the last page used the time up', async () => {
    const h = harness({ step: 100 });
    assert.strictEqual(await runInPages(h.options(5, 50)), 'finished');
  });

  it('starts from the cursor it is given', async () => {
    const h = harness();
    assert.strictEqual(await runInPages(h.options(12, Infinity, { cursor: 10 })), 'finished');
    assert.deepStrictEqual(h.handled, [name(10), name(11)]);
  });

  it('stops when the edition is deleted', async () => {
    const h = harness({ abortAfter: 1 });
    const outcome = await runInPages(h.options(20, Infinity));
    assert.strictEqual(outcome, 'aborted');
    assert.deepStrictEqual(h.saved, [5]);
  });

  it('does nothing for nobody', async () => {
    const h = harness();
    assert.strictEqual(await runInPages(h.options(0, Infinity)), 'finished');
    assert.deepStrictEqual(h.saved, []);
    assert.deepStrictEqual(h.handled, []);
  });

  it('keeps going past an empty page that has more to come', async () => {
    const handled: string[] = [];
    const outcome = await runInPages({
      cursor: 0,
      readPage: async (cursor) =>
        cursor === 0
          ? { cursor: 7, entries: [] }
          : { cursor: 0, entries: [['amy', 'x']] },
      batchSize: 5,
      deadline: Infinity,
      now: Date.now,
      handle: async ([entry]) => {
        handled.push(entry);
      },
      saved: async () => undefined,
      abort: async () => false,
    });
    assert.strictEqual(outcome, 'finished');
    assert.deepStrictEqual(handled, ['amy']);
  });

  it('splits a page bigger than a batch, a batch at once and never more', async () => {
    let running = 0;
    let highest = 0;
    let handled = 0;
    await runInPages({
      cursor: 0,
      // A small hash comes back whole, however small the page asked for.
      readPage: scanOf(12, 100),
      batchSize: 4,
      deadline: Infinity,
      now: Date.now,
      handle: async () => {
        running++;
        highest = Math.max(highest, running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        running--;
        handled++;
      },
      saved: async () => undefined,
      abort: async () => false,
    });
    assert.strictEqual(highest, 4);
    assert.strictEqual(handled, 12);
  });
});

describe('a big edition finishes across several runs', () => {
  it('resumes from the saved place every time and sees everyone', async () => {
    let saved = '';
    let runs = 0;
    const handled: string[] = [];
    for (;;) {
      runs++;
      assert.ok(runs < 20, 'never finishes');
      let clock = 0;
      const outcome = await runInPages({
        cursor: parseScanCursor(saved),
        readPage: scanOf(53, 5),
        batchSize: 5,
        deadline: 20,
        now: () => clock,
        handle: async ([entry]) => {
          handled.push(entry);
        },
        saved: async (cursor) => {
          saved = String(cursor);
          clock += 10;
        },
        abort: async () => false,
      });
      if (outcome === 'finished') break;
    }
    assert.ok(runs > 1, 'the test must actually need more than one run');
    assert.deepStrictEqual([...handled].sort(), Array.from({ length: 53 }, (_, i) => name(i)));
    assert.strictEqual(new Set(handled).size, handled.length, 'nobody twice');
  });

  it('has a budget that leaves room for the recap itself', () => {
    assert.ok(FINALIZE_BUDGET_MS > 0 && FINALIZE_BUDGET_MS <= 15_000);
  });
});
