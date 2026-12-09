import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { redis } from '@devvit/web/server';
import { BATTLES_PER_DAY } from '../shared/game.js';
import { finalizePost } from './core/finalize.js';
import { FINALIZE_BATCH_SIZE } from './finalize-utils.js';
import { makeBattle } from './core/reddit-data/battle.js';
import type { Fighter } from './core/reddit-data.js';
import { aggVersionKey, battlesKey, closedKey, finalizeCursorKey, finalizedKey, finalizedUsersKey, postDeletedKey, resultsKey, scoreDistKey, bestKey } from './core/hive/keys.js';

// finalizePost against a small in-memory Redis, patched onto the real client.
const strings = new Map<string, string>();
const hashes = new Map<string, Record<string, string>>();
const cursorSaves: string[] = [];
/** Pages asked of hScan: [cursor, count]. */
/** How many times each player's bests were written. */
const bestWrites = new Map<string, number>();
const scans: [number, number | undefined][] = [];
/** Page-level marker reads: [key, how many names]. */
const hMGets: [string, number][] = [];
/** Ways a real scan can misbehave without breaking its promise (every entry that stays is returned at least once). */
const scanQuirks = { repeatLast: false, emptyFirst: false };
/** The cursor of the empty first page: not a position, just "read again". */
const EMPTY_HOP = 999_999;

type Op = () => void;
const fake = {
  get: async (key: string) => strings.get(key),
  set: async (key: string, value: string) => {
    if (key.endsWith(':finalize-cursor')) cursorSaves.push(value);
    strings.set(key, value);
    return 'OK';
  },
  del: async (...keys: string[]) => {
    for (const key of keys.flat()) {
      strings.delete(key);
      hashes.delete(key);
    }
  },
  expire: async () => undefined,
  hGet: async (key: string, field: string) => hashes.get(key)?.[field],
  hMGet: async (key: string, fields: string[]) => {
    hMGets.push([key, fields.length]);
    return fields.map((field) => hashes.get(key)?.[field] ?? null);
  },
  hGetAll: async (key: string) => {
    // The plays hash can be huge: finalizing must page it with hScan, never read it whole.
    if (key === resultsKey(POST)) throw new Error('finalizePost must not hGetAll the plays hash');
    return { ...(hashes.get(key) ?? {}) };
  },
  hSet: async (key: string, fields: Record<string, string>) => {
    if (key.startsWith('user:') && key.endsWith(':best')) bestWrites.set(key, (bestWrites.get(key) ?? 0) + 1);
    hashes.set(key, { ...(hashes.get(key) ?? {}), ...fields });
    return Object.keys(fields).length;
  },
  hIncrBy: async (key: string, field: string, by: number) => {
    const next = Number(hashes.get(key)?.[field] ?? 0) + by;
    hashes.set(key, { ...(hashes.get(key) ?? {}), [field]: String(next) });
    return next;
  },
  // A scan in no useful order (newest name first), `count` fields a page, the
  // cursor a position in that order and 0 once it is done. The quirks add what
  // Redis is allowed to do: return a field twice, and start with an empty page
  // that still has more to come.
  hScan: async (key: string, cursor: number, _pattern?: string, count = 10) => {
    scans.push([cursor, count]);
    if (scanQuirks.emptyFirst && cursor === 0) return { cursor: EMPTY_HOP, fieldValues: [] };
    const position = cursor === EMPTY_HOP ? 0 : cursor;
    const all = hashes.get(key) ?? {};
    const names = Object.keys(all).sort().reverse();
    const slice = names.slice(position, position + count);
    if (scanQuirks.repeatLast && position > 0) slice.unshift(names[position - 1] as string);
    const next = position + count >= names.length ? 0 : position + count;
    return { cursor: next, fieldValues: slice.map((field) => ({ field, value: all[field] as string })) };
  },
  watch: async () => {
    const queued: Op[] = [];
    const tx = {
      unwatch: async () => 'OK',
      multi: async () => undefined,
      set: async (key: string, value: string) => void queued.push(() => void fake.set(key, value)),
      hSet: async (key: string, fields: Record<string, string>) => void queued.push(() => void fake.hSet(key, fields)),
      hIncrBy: async (key: string, field: string, by: number) => void queued.push(() => void fake.hIncrBy(key, field, by)),
      expire: async () => undefined,
      exec: async () => {
        for (const op of queued) op();
        return [];
      },
    };
    return tx;
  },
};
/** How many players the day's score counts hold in all (one count per player, no names). */
const scoreCountTotal = (): number =>
  Object.values(hashes.get(scoreDistKey(POST)) ?? {}).reduce((sum, n) => sum + Number(n), 0);
const real = redis as unknown as Record<string, unknown>;
const saved = Object.fromEntries(Object.keys(fake).map((name) => [name, real[name]]));
const install = () => Object.assign(real, fake);
const restore = () => Object.assign(real, saved);

const fighter = (name: string, subscribers: number): Fighter => ({
  name,
  id: undefined,
  subscribers,
  window: 'week',
  posts: [],
  top: null,
});

const POST = 't3_big';
const battles = Array.from({ length: BATTLES_PER_DAY }, (_, i) =>
  makeBattle(fighter(`aa${i}`, 1000 + i), fighter(`bb${i}`, 5000 + i), { a: `aa${i}`, b: `bb${i}`, metric: 'size', seed: 50 })
);

const seed = (count: number) => {
  strings.set(battlesKey(POST), JSON.stringify(battles));
  strings.set(aggVersionKey(POST), '2');
  hashes.set(`h:${POST}:agg`, { n: String(count) });
  const plays: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    const name = `user${String(i).padStart(3, '0')}`;
    plays[name] = JSON.stringify({ picks: Array.from({ length: BATTLES_PER_DAY }, () => ({ side: 'B', guessA: 50 })), streak: 1 });
  }
  hashes.set(resultsKey(POST), plays);
  return Object.keys(plays).sort();
};

const recorded = (): string[] => Object.keys(hashes.get(finalizedUsersKey(POST)) ?? {}).sort();

/** Small pages, saved after every page: keeps the walk-through tests multi-page with few players. */
const SMALL = { batchSize: 20, saveEveryPages: 1 };

const quiet = async <T>(run: () => Promise<T>): Promise<T> => {
  const log = console.log;
  console.log = () => undefined;
  try {
    return await run();
  } finally {
    console.log = log;
  }
};

describe('finalizePost', () => {
  beforeEach(() => {
    strings.clear();
    hashes.clear();
    cursorSaves.length = 0;
    scans.length = 0;
    hMGets.length = 0;
    bestWrites.clear();
    scanQuirks.repeatLast = false;
    scanQuirks.emptyFirst = false;
    install();
  });

  it('scores everyone and marks the edition finalized', async () => {
    try {
      const players = seed(45);
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
      assert.deepStrictEqual(recorded(), players);
      assert.strictEqual(strings.get(finalizedKey(POST)), '1');
      assert.strictEqual(strings.get(closedKey(POST)), '1');
      assert.strictEqual(strings.has(finalizeCursorKey(POST)), false, 'the cursor is cleared at the end');
      assert.ok(hashes.get(bestKey('user000')));
      assert.strictEqual(scoreCountTotal(), 45, 'every player is counted on their total, once');
    } finally {
      restore();
    }
  });

  it('stops when the time is up, then resumes without scoring anyone twice', async () => {
    try {
      const players = seed(45);
      let clock = 0;
      // Each saved batch costs 60 ms of a 100 ms budget: two batches fit.
      // The cursor is written inside a transaction, so that is where the clock moves.
      const origWatch = fake.watch;
      real['watch'] = async (...args: unknown[]) => {
        const tx = await (origWatch as (...a: unknown[]) => Promise<Record<string, unknown>>)(...args);
        const txSet = tx['set'] as (key: string, value: string) => Promise<void>;
        tx['set'] = async (key: string, value: string) => {
          if (key.endsWith(':finalize-cursor')) clock += 60;
          return txSet(key, value);
        };
        return tx;
      };

      const first = await quiet(() => finalizePost(POST, 1, { ...SMALL, deadline: 100, now: () => clock }));
      assert.strictEqual(first, 'partial');
      assert.strictEqual(strings.has(finalizedKey(POST)), false, 'not marked finalized yet');
      // The scan's order is not the name order; the fake scans newest name first.
      assert.deepStrictEqual(recorded(), players.slice(5), 'two pages of 20 from the start of the scan');
      assert.strictEqual(strings.get(finalizeCursorKey(POST)), '40', 'the scan cursor, not a name');

      install();
      const second = await finalizePost(POST, 1, SMALL);
      assert.strictEqual(second, 'finalized');
      assert.deepStrictEqual(recorded(), players);
      assert.strictEqual(scoreCountTotal(), 45, 'a resumed run counts nobody twice');
      assert.strictEqual(strings.has(finalizeCursorKey(POST)), false);
      // The second run did only the five players left (one page), not all 45,
      // and the scan's last page saves nothing: it ends the walk.
      assert.deepStrictEqual(cursorSaves, ['20', '40']);
      assert.deepStrictEqual(scans, [[0, 20], [20, 20], [40, 20]], 'two pages, then one more after the resume');
    } finally {
      restore();
    }
  });

  it('asks Redis for a page at a time and starts from a saved cursor', async () => {
    try {
      const players = seed(45);
      strings.set(finalizeCursorKey(POST), '20');
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
      assert.deepStrictEqual(scans, [[20, 20], [40, 20]]);
      assert.deepStrictEqual(recorded(), players.slice(0, 25), 'the 20 players before the saved place are left alone');
    } finally {
      restore();
    }
  });

  it('starts over, safely, from the username an earlier version saved', async () => {
    try {
      const players = seed(25);
      strings.set(finalizeCursorKey(POST), 'user010');
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
      assert.deepStrictEqual(scans[0], [0, 20]);
      assert.deepStrictEqual(recorded(), players);
    } finally {
      restore();
    }
  });

  it('scores a player once when the scan returns them twice', async () => {
    try {
      const players = seed(45);
      scanQuirks.repeatLast = true;
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
      assert.deepStrictEqual(recorded(), players);
      for (const name of players) {
        assert.strictEqual(bestWrites.get(bestKey(name)), 1, `${name} written once`);
      }
    } finally {
      restore();
    }
  });

  it('is not fooled by an empty page that has more to come', async () => {
    try {
      const players = seed(30);
      scanQuirks.emptyFirst = true;
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
      assert.deepStrictEqual(recorded(), players);
    } finally {
      restore();
    }
  });

  it('finalizes an edition nobody played', async () => {
    try {
      seed(0);
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
      assert.strictEqual(strings.get(finalizedKey(POST)), '1');
    } finally {
      restore();
    }
  });

  it('is finalized, with nothing to do, when called again', async () => {
    try {
      seed(5);
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
    } finally {
      restore();
    }
  });

  it('does nothing for a deleted edition', async () => {
    try {
      seed(5);
      strings.set(postDeletedKey(POST), '1');
      assert.strictEqual(await finalizePost(POST, 1, SMALL), 'deleted');
      assert.deepStrictEqual(recorded(), []);
    } finally {
      restore();
    }
  });
  describe('at production settings', () => {
    it('walks a big edition in pages of the batch size and saves the place every few pages', async () => {
      try {
        const players = seed(FINALIZE_BATCH_SIZE * 4 + 25);
        assert.strictEqual(await finalizePost(POST, 1), 'finalized');
        assert.deepStrictEqual(recorded(), players);
        assert.deepStrictEqual(
          scans,
          [0, 1, 2, 3, 4].map((page) => [page * FINALIZE_BATCH_SIZE, FINALIZE_BATCH_SIZE]),
          'five pages, each the size of the batch'
        );
        // The save falls after the third page, at a cursor of 3 x the batch. The last
        // page ends the scan, so it saves nothing.
        assert.deepStrictEqual(cursorSaves, [String(3 * FINALIZE_BATCH_SIZE)]);
        assert.deepStrictEqual(
          hMGets.map(([key]) => key),
          Array(5).fill(finalizedUsersKey(POST)),
          'one marker read per page'
        );
        assert.strictEqual(scoreCountTotal(), players.length, 'everyone counted once');
        assert.strictEqual(strings.has(finalizeCursorKey(POST)), false);
      } finally {
        restore();
      }
    });
  });

  it('saves the place it reached when the time runs out between saves, so the next run repeats no page', async () => {
    try {
      const players = seed(100);
      let clock = 0;
      // Every page costs 60 ms of a 100 ms budget: two pages fit, which is fewer than
      // the three between saves, so only the flush on the way out can save the place.
      const origScan = fake.hScan;
      real['hScan'] = async (...args: Parameters<typeof origScan>) => {
        clock += 60;
        return origScan(...args);
      };
      const options = { batchSize: 20, saveEveryPages: 3 };
      const first = await quiet(() => finalizePost(POST, 1, { ...options, deadline: 100, now: () => clock }));
      assert.strictEqual(first, 'partial');
      assert.deepStrictEqual(cursorSaves, ['40'], 'one save, made on the way out');
      assert.strictEqual(strings.get(finalizeCursorKey(POST)), '40');
      assert.strictEqual(recorded().length, 40);

      install();
      scans.length = 0;
      assert.strictEqual(await finalizePost(POST, 1, options), 'finalized');
      assert.deepStrictEqual(scans[0], [40, 20], 'resumed after the pages already done');
      assert.deepStrictEqual(recorded(), players);
      for (const name of players) assert.strictEqual(bestWrites.get(bestKey(name)), 1, `${name} written once`);
      assert.strictEqual(scoreCountTotal(), 100);
    } finally {
      restore();
    }
  });

  it('after a crash between saves, repeats the unsaved pages and still counts nobody twice', async () => {
    try {
      const players = seed(120);
      const options = { batchSize: 20, saveEveryPages: 3 };
      const origScan = fake.hScan;
      // The sixth page (cursor 100) fails. Saves fell after page 3 only (cursor 60),
      // so pages 4 and 5 (players 60 to 99) are done but unsaved.
      real['hScan'] = async (...args: Parameters<typeof origScan>) => {
        if (args[1] === 100) throw new Error('boom');
        return origScan(...args);
      };
      await assert.rejects(quiet(() => finalizePost(POST, 1, options)), /boom/);
      assert.deepStrictEqual(cursorSaves, ['60']);
      assert.strictEqual(recorded().length, 100, 'five pages were scored before the crash');

      install();
      scans.length = 0;
      assert.strictEqual(await finalizePost(POST, 1, options), 'finalized');
      assert.deepStrictEqual(scans[0], [60, 20], 'the two unsaved pages are walked again');
      assert.deepStrictEqual(recorded(), players);
      for (const name of players) assert.strictEqual(bestWrites.get(bestKey(name)), 1, `${name} written once, repeat or not`);
      assert.strictEqual(scoreCountTotal(), 120, 'the repeated players are not counted again');
    } finally {
      restore();
    }
  });

  it('saves no place for an edition deleted partway', async () => {
    try {
      seed(100);
      const origScan = fake.hScan;
      real['hScan'] = async (...args: Parameters<typeof origScan>) => {
        if (args[1] === 40) strings.set(postDeletedKey(POST), '1');
        return origScan(...args);
      };
      assert.strictEqual(await quiet(() => finalizePost(POST, 1, { batchSize: 20, saveEveryPages: 3 })), 'deleted');
      assert.deepStrictEqual(cursorSaves, [], 'nothing to resume: the edition is gone');
    } finally {
      restore();
    }
  });
  describe('the page-level read of who is already finalized', () => {
    const markDone = (names: string[]) =>
      hashes.set(finalizedUsersKey(POST), Object.fromEntries(names.map((name) => [name, '1'])));

    it('skips players it says are done: no commit is even attempted for them', async () => {
      try {
        const players = seed(45);
        const done = players.slice(0, 20);
        markDone(done);
        assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
        for (const name of done) assert.strictEqual(bestWrites.get(bestKey(name)), undefined, `${name} left alone`);
        for (const name of players.slice(20)) assert.strictEqual(bestWrites.get(bestKey(name)), 1, `${name} written once`);
        assert.strictEqual(scoreCountTotal(), 25, 'only the players not yet done are counted');
        assert.deepStrictEqual(hMGets, [[finalizedUsersKey(POST), 20], [finalizedUsersKey(POST), 20], [finalizedUsersKey(POST), 5]]);
      } finally {
        restore();
      }
    });

    it('still walks to the end, and finalizes, when every player on every page is done', async () => {
      try {
        const players = seed(45);
        markDone(players);
        assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
        assert.strictEqual(bestWrites.size, 0);
        assert.strictEqual(strings.get(finalizedKey(POST)), '1');
        assert.strictEqual(strings.has(finalizeCursorKey(POST)), false);
      } finally {
        restore();
      }
    });

    it('goes ahead with the whole page when the read fails, since each commit checks for itself', async () => {
      try {
        const players = seed(45);
        markDone(players.slice(0, 10));
        real['hMGet'] = async () => {
          throw new Error('redis down');
        };
        const log = console.error;
        console.error = () => undefined;
        try {
          assert.strictEqual(await finalizePost(POST, 1, SMALL), 'finalized');
        } finally {
          console.error = log;
        }
        // No unscored player is missed. The ten already done were handed to their commit and
        // found done there, so they are not written again and not counted again.
        assert.deepStrictEqual(recorded(), players);
        for (const name of players.slice(10)) assert.strictEqual(bestWrites.get(bestKey(name)), 1);
        for (const name of players.slice(0, 10)) assert.strictEqual(bestWrites.get(bestKey(name)), undefined);
        assert.strictEqual(scoreCountTotal(), 35);
      } finally {
        restore();
      }
    });
  });
});
