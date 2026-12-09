import { describe, it } from 'node:test';
import assert from 'node:assert';
import { FINALIZE_BATCH_SIZE, FINALIZE_BUDGET_MS, FINALIZE_SAVE_EVERY_PAGES, parseScanCursor, runInPages, skipFinalized } from './finalize-utils.js';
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
      options: (count: number, deadline: number, extra: { cursor?: number; size?: number; batchSize?: number; saveEvery?: number } = {}) => ({
        cursor: extra.cursor ?? 0,
        readPage: scanOf(count, extra.size ?? 5),
        batchSize: extra.batchSize ?? 5,
        saveEvery: extra.saveEvery,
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

  it('saves the place every few pages when asked to', async () => {
    const h = harness();
    // 8 pages of 5: the scan ends on the eighth, so the places saved are after pages 3 and 6.
    assert.strictEqual(await runInPages(h.options(40, Infinity, { saveEvery: 3 })), 'finished');
    assert.deepStrictEqual(h.saved, [15, 30]);
    assert.strictEqual(h.handled.length, 40);
  });

  it('saves the place it reached when the time runs out before the next save is due', async () => {
    const h = harness({ step: 0 });
    let clock = 0;
    const outcome = await runInPages({
      ...h.options(40, 100, { saveEvery: 3 }),
      now: () => clock,
      // Each page read costs 60 ms: two pages start (0 and 60), the third (120) does not.
      readPage: async (cursor) => { clock += 60; return scanOf(40, 5)(cursor); },
    });
    assert.strictEqual(outcome, 'out-of-time');
    assert.deepStrictEqual(h.saved, [10], 'two pages done, fewer than three, so the exit saves them');
    assert.strictEqual(h.handled.length, 10);
  });

  it('does not save twice for the same place when the time runs out right after a save', async () => {
    const h = harness({ step: 10 });
    const outcome = await runInPages(h.options(40, 25, { saveEvery: 1 }));
    assert.strictEqual(outcome, 'out-of-time');
    assert.deepStrictEqual(h.saved, [5, 10, 15], 'every place once, none repeated on the way out');
  });

  it('saves nothing on the way out of a deleted edition', async () => {
    const h = harness({ abortAfter: 2 });
    let clock = 0;
    const outcome = await runInPages({
      ...h.options(40, 100, { saveEvery: 3 }),
      now: () => clock,
      readPage: async (cursor) => { clock += 60; return scanOf(40, 5)(cursor); },
    });
    // Two pages are read (the checks are made alongside the reads); at the third
    // the time is up and the edition turns out to be deleted.
    assert.strictEqual(outcome, 'aborted');
    assert.deepStrictEqual(h.saved, []);
  });

  it('asks whether to stop while the page is being read, not before it', async () => {
    const events: string[] = [];
    await runInPages({
      cursor: 0,
      readPage: async () => {
        events.push('read:start');
        await new Promise((resolve) => setTimeout(resolve, 1));
        events.push('read:end');
        return { cursor: 0, entries: [] };
      },
      batchSize: 5,
      deadline: Infinity,
      now: Date.now,
      handle: async () => undefined,
      saved: async () => undefined,
      abort: async () => {
        events.push('abort:start');
        await new Promise((resolve) => setTimeout(resolve, 1));
        events.push('abort:end');
        return false;
      },
    });
    assert.deepStrictEqual(events.slice(0, 2).sort(), ['abort:start', 'read:start'], 'both begin before either ends');
  });

  it('drops a page it read if the edition turned out to be deleted', async () => {
    const h = harness();
    const outcome = await runInPages({ ...h.options(20, Infinity), abort: async () => true });
    assert.strictEqual(outcome, 'aborted');
    assert.deepStrictEqual(h.handled, [], 'nobody on the dropped page is handled');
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

  it('waits for the rest of a batch to settle before it rejects, and starts nothing after', async () => {
    const started: string[] = [];
    const finished: string[] = [];
    const saved: number[] = [];
    let pagesRead = 0;
    await assert.rejects(
      runInPages({
        cursor: 0,
        readPage: async (cursor) => { pagesRead++; return scanOf(40, 10)(cursor); },
        batchSize: 5,
        deadline: Infinity,
        now: Date.now,
        handle: async ([entry]) => {
          started.push(entry);
          // The failing player is the quickest; the others in the batch take longer.
          await new Promise((resolve) => setTimeout(resolve, entry === name(1) ? 1 : 20));
          if (entry === name(1)) throw new Error('commit failed');
          finished.push(entry);
        },
        saved: async (cursor) => { saved.push(cursor); },
        abort: async () => false,
      }),
      /commit failed/
    );
    // By the time it has rejected, nobody from the batch is still running.
    assert.deepStrictEqual([...finished].sort(), [name(0), name(2), name(3), name(4)]);
    assert.deepStrictEqual([...started].sort(), [name(0), name(1), name(2), name(3), name(4)], 'the next batch never started');
    assert.strictEqual(pagesRead, 1, 'and no later page was read');
    assert.deepStrictEqual(saved, [], 'the place is not moved past a page that failed');
  });

  it('rethrows the failure first in the batch\'s order when several players fail', async () => {
    await assert.rejects(
      runInPages({
        cursor: 0,
        readPage: scanOf(5, 5),
        batchSize: 5,
        deadline: Infinity,
        now: Date.now,
        handle: async ([entry]) => {
          await new Promise((resolve) => setTimeout(resolve, entry === name(3) ? 1 : 5));
          if (entry === name(3) || entry === name(0)) throw new Error(`failed ${entry}`);
        },
        saved: async () => undefined,
        abort: async () => false,
      }),
      // p003 fails sooner, but p000 comes first in the batch: the same error on every run.
      new RegExp(`failed ${name(0)}`)
    );
  });

  it('turns a handler that throws before it awaits into a rejection, after the batch', async () => {
    const finished: string[] = [];
    await assert.rejects(
      runInPages({
        cursor: 0,
        readPage: scanOf(3, 3),
        batchSize: 3,
        deadline: Infinity,
        now: Date.now,
        handle: ((entry: readonly [string, string]) => {
          if (entry[0] === name(0)) throw new Error('sync failure');
          return new Promise<void>((resolve) => setTimeout(() => { finished.push(entry[0]); resolve(); }, 5));
        }) as (entry: readonly [string, string]) => Promise<void>,
        saved: async () => undefined,
        abort: async () => false,
      }),
      /sync failure/
    );
    assert.deepStrictEqual([...finished].sort(), [name(1), name(2)]);
  });
});

describe('skipFinalized', () => {
  const entries = [['amy', 'a'], ['bob', 'b'], ['cat', 'c'], ['dan', 'd']] as const;

  it('drops the players marked done and keeps the order of the rest', () => {
    assert.deepStrictEqual(skipFinalized(entries, ['1', null, '1', null]), [entries[1], entries[3]]);
  });

  it('keeps everyone the marker does not say is done', () => {
    assert.deepStrictEqual(skipFinalized(entries, [null, null, null, null]), [...entries]);
    // Only the exact marker counts, nothing that merely looks like a yes.
    assert.deepStrictEqual(skipFinalized(entries, ['0', '', 'true', undefined]), [...entries]);
  });

  it('keeps everyone when the flags are missing', () => {
    assert.deepStrictEqual(skipFinalized(entries, []), [...entries]);
  });

  it('can drop everyone', () => {
    assert.deepStrictEqual(skipFinalized(entries, ['1', '1', '1', '1']), []);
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

  it('resumes correctly when the place is saved every few pages', async () => {
    let saved = '';
    let runs = 0;
    const handled: string[] = [];
    for (;;) {
      runs++;
      assert.ok(runs < 30, 'never finishes');
      let clock = 0;
      const outcome = await runInPages({
        cursor: parseScanCursor(saved),
        // 4 pages fit a run (the clock moves 10 a page, the budget is 35), which is
        // not a multiple of the 3 pages between saves: the exit save has to carry it.
        readPage: async (cursor) => { clock += 10; return scanOf(97, 5)(cursor); },
        batchSize: 5,
        saveEvery: 3,
        deadline: 35,
        now: () => clock,
        handle: async ([entry]) => { handled.push(entry); },
        saved: async (cursor) => { saved = String(cursor); },
        abort: async () => false,
      });
      if (outcome === 'finished') break;
    }
    assert.ok(runs > 1, 'the test must actually need more than one run');
    assert.deepStrictEqual([...handled].sort(), Array.from({ length: 97 }, (_, i) => name(i)));
    assert.strictEqual(new Set(handled).size, handled.length, 'nobody twice, because every stop saved its place');
  });

  it('has the settings the throughput numbers were measured with', () => {
    assert.strictEqual(FINALIZE_BATCH_SIZE, 50);
    assert.strictEqual(FINALIZE_SAVE_EVERY_PAGES, 3);
  });

  it('has a budget that leaves room for the recap itself', () => {
    assert.ok(FINALIZE_BUDGET_MS > 0 && FINALIZE_BUDGET_MS <= 15_000);
  });
});
