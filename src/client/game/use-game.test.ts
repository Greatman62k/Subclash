import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { GameState, Pick } from '../../shared/game.js';

/**
 * The wiring of `useGame`'s refresh effect, run for real: React, the hook, the
 * api module and the schedule, in jsdom, on a fake clock, against a stub
 * `fetch`. `refresh-schedule.test.ts` proves the schedule; this proves the hook
 * starts it, restarts it and ends it on the right conditions. Changing the
 * effect's dependency list, dropping the visibility listener or forgetting to
 * stop the schedule on cleanup fails a test here.
 *
 * Time only moves when a test says (`advance`), one second at a time, with the
 * promises settled between steps, so a refresh that ends at second 15 arms its
 * next wait at second 15, exactly as in a browser.
 *
 * `Math.random` is stubbed per test, which is what exercises the +/-20% spread
 * through the hook: 0 is the shortest wait, 1 the longest, 0.5 the plain base.
 */

type Game = ReturnType<typeof import('./use-game.js').useGame>;
type Reply = GameState | Error;

const START = 1_800_000_000_000;
const POST = 't3_today';
const OTHER_POST = 't3_tomorrow';

const mine = { total: 210, maxTotal: 300, streak: 1, upset: null, fight: null, battles: [] };

/** The parts of a state the hook reads; everything else is left out on purpose. */
const edition = (postId: string, overrides: Partial<GameState> = {}): GameState =>
  ({
    postId,
    username: 'tester',
    closed: false,
    test: false,
    dayNumber: 4,
    battles: [],
    players: 10,
    mine,
    takes: [],
    chart: null,
    ...overrides,
  }) as unknown as GameState;

const picks: Pick[] = [
  { side: 'A', guessA: 40 },
  { side: 'B', guessA: 60 },
  { side: 'A', guessA: 55 },
] as unknown as Pick[];

let dom: JSDOM;
let createRoot: typeof import('react-dom/client').createRoot;
let useGame: typeof import('./use-game.js').useGame;

const settle = async (): Promise<void> => {
  for (let i = 0; i < 25; i++) await Promise.resolve();
};

describe('useGame refresh wiring (real React in jsdom)', () => {
  let visibility: 'visible' | 'hidden' = 'visible';
  /** Seconds since the test started, for full-state and compact-live requests. */
  let stateCalls: number[] = [];
  let liveCalls: number[] = [];
  let playCalls = 0;
  let live = new Set<unknown>();
  /** The `visibilitychange` listeners on the page right now (a leaked one does nothing visible once the schedule is stopped). */
  let listeners = new Set<unknown>();
  let latest: Game | null = null;
  let root: ReturnType<typeof createRoot> | null = null;
  let respond: (call: number) => Reply = () => edition(POST);
  let playReply: GameState = edition(POST);
  const originalFetch = globalThis.fetch;
  const originalRandom = Math.random;

  const seconds = (): number => (Date.now() - START) / 1000;

  const Probe = () => {
    latest = useGame();
    return null;
  };

  const game = (): Game => {
    assert.ok(latest, 'the hook has rendered');
    return latest;
  };

  const advance = async (secs: number): Promise<void> => {
    for (let i = 0; i < secs; i++) {
      await act(async () => {
        mock.timers.tick(1000);
        await settle();
      });
    }
  };

  const setVisible = async (visible: boolean): Promise<void> => {
    visibility = visible ? 'visible' : 'hidden';
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
      await settle();
    });
  };

  const mount = async (): Promise<void> => {
    const container = dom.window.document.createElement('div');
    dom.window.document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(createElement(Probe));
      await settle();
    });
  };

  const unmount = async (): Promise<void> => {
    await act(async () => {
      root?.unmount();
      await settle();
    });
    root = null;
  };

  const stubRandom = (...values: number[]): void => {
    let i = 0;
    Math.random = () => values[i++ % values.length] ?? 0.5;
  };

  before(async () => {
    dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://subclash.test/',
      pretendToBeVisual: true,
    });
    const g = globalThis as Record<string, unknown>;
    g['window'] = dom.window;
    g['document'] = dom.window.document;
    for (const name of ['HTMLElement', 'Node', 'Event', 'MutationObserver', 'getComputedStyle']) {
      g[name] = (dom.window as unknown as Record<string, unknown>)[name];
    }
    Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
    g['IS_REACT_ACT_ENVIRONMENT'] = true;
    const doc = dom.window.document;
    Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => visibility });
    // Wrapped once for the whole file; `listeners` is reset by every test.
    const add = doc.addEventListener.bind(doc) as (...args: unknown[]) => void;
    const remove = doc.removeEventListener.bind(doc) as (...args: unknown[]) => void;
    doc.addEventListener = ((type: string, listener: unknown, ...rest: unknown[]) => {
      if (type === 'visibilitychange') listeners.add(listener);
      add(type, listener, ...rest);
    }) as typeof doc.addEventListener;
    doc.removeEventListener = ((type: string, listener: unknown, ...rest: unknown[]) => {
      if (type === 'visibilitychange') listeners.delete(listener);
      remove(type, listener, ...rest);
    }) as typeof doc.removeEventListener;
    // Imported only now: react-dom and the hook look for a browser when they load.
    ({ createRoot } = await import('react-dom/client'));
    ({ useGame } = await import('./use-game.js'));
  });

  after(() => {
    dom.window.close();
  });

  beforeEach(() => {
    visibility = 'visible';
    stateCalls = [];
    liveCalls = [];
    playCalls = 0;
    live = new Set();
    listeners = new Set();
    latest = null;
    respond = () => edition(POST);
    playReply = edition(POST, { mine });
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START });
    // Every timer the page asks for goes through here, so a test can see what is left running.
    dom.window.setTimeout = ((run: () => void, ms?: number) => {
      const handle = globalThis.setTimeout(() => {
        live.delete(handle);
        run();
      }, ms);
      live.add(handle);
      return handle;
    }) as unknown as typeof dom.window.setTimeout;
    dom.window.clearTimeout = ((handle: unknown) => {
      live.delete(handle);
      globalThis.clearTimeout(handle as never);
    }) as unknown as typeof dom.window.clearTimeout;
    globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/api/game/state')) {
        const reply = respond(stateCalls.length + liveCalls.length);
        stateCalls.push(seconds());
        if (reply instanceof Error) throw reply;
        return json(reply);
      }
      if (url.includes('/api/game/live')) {
        const reply = respond(stateCalls.length + liveCalls.length);
        liveCalls.push(seconds());
        if (reply instanceof Error) throw reply;
        return json({
          postId: reply.postId,
          closed: reply.closed,
          players: reply.players,
          mine: reply.mine,
          chartCounts: reply.chart?.mine !== null ? reply.chart?.counts ?? null : null,
        });
      }
      if (url.endsWith('/api/game/play') && init?.method === 'POST') {
        playCalls += 1;
        return json(playReply);
      }
      if (url.endsWith('/api/game/takes')) return json([]);
      return json({ message: `unexpected request ${url}` }, 500);
    }) as typeof fetch;
    stubRandom(0.5);
  });

  afterEach(async () => {
    if (root) await unmount();
    mock.timers.reset();
    globalThis.fetch = originalFetch;
    Math.random = originalRandom;
    dom.window.document.body.replaceChildren();
    dom.window.localStorage.clear();
  });

  /** Requests after the first (the load), as seconds since the page loaded. */
  const refreshes = (): number[] => liveCalls;

  describe('a finished, still-open result', () => {
    it('refreshes at 15, 45, 105, 225, 345, 465 and 585 s, and the state it gets replaces the old one', async () => {
      respond = (call) => edition(POST, { players: 10 + call });
      await mount();
      assert.equal(game().state?.players, 10);
      await advance(600);
      // 7 requests in 10 minutes (it was 40 on the old 15 s timer). If a refresh restarted the
      // schedule, which is what a state in the effect's dependencies would do, these would be 15 s apart.
      assert.deepEqual(refreshes(), [15, 45, 105, 225, 345, 465, 585]);
      assert.equal(game().state?.players, 17);
      assert.equal(stateCalls.length, 1, 'the compact poll never refetches the full state while open');
    });

    it('spreads the waits 20% shorter when the dice say 0: 12, 36, 84, 180, 276, 372, 468, 564', async () => {
      stubRandom(0);
      await mount();
      await advance(600);
      assert.deepEqual(refreshes(), [12, 36, 84, 180, 276, 372, 468, 564]);
    });

    it('spreads the waits 20% longer when the dice say 1: 18, 54, 126, 270, 414, 558', async () => {
      stubRandom(1);
      await mount();
      await advance(600);
      assert.deepEqual(refreshes(), [18, 54, 126, 270, 414, 558]);
    });

    it('takes a fresh draw for every wait: 12, 36 (30 s x 1.2), 48 (60 s x 0.8), 144 (120 s x 1.2), 96', async () => {
      stubRandom(0, 1, 0, 1, 0);
      await mount();
      await advance(340);
      assert.deepEqual(refreshes(), [12, 48, 96, 240, 336]);
    });

    it('keeps the last good state through an outage, and asks no more often while it lasts', async () => {
      respond = (call) => (call === 0 ? edition(POST, { players: 10 }) : new Error('offline'));
      await mount();
      await advance(130);
      assert.deepEqual(refreshes(), [15, 45, 105]);
      assert.equal(game().state?.players, 10);
      assert.equal(game().error, null);
      respond = (call) => edition(POST, { players: 20 + call });
      await advance(120);
      assert.equal(game().state?.players, 24);
    });

    it('ignores an answer about another post', async () => {
      respond = (call) => (call === 0 ? edition(POST) : edition(OTHER_POST, { players: 99 }));
      await mount();
      await advance(20);
      assert.equal(stateCalls.length, 1, 'a live refresh does not make a full-state request');
      assert.equal(liveCalls.length, 1);
      assert.equal(game().state?.postId, POST);
      assert.equal(game().state?.players, 10);
    });

    it('stops for good when a refresh says the edition has closed', async () => {
      respond = (call) => edition(POST, { closed: call >= 2 });
      await mount();
      await advance(60);
      assert.deepEqual(refreshes(), [15, 45]);
      assert.deepEqual(stateCalls, [0, 45], 'closure causes one full-state hand-off');
      assert.equal(game().state?.closed, true);
      assert.equal(live.size, 0, 'no wait is left running');
      assert.equal(listeners.size, 0, 'and nothing listens for the page coming back');
      await advance(900);
      assert.equal(stateCalls.length, 2);
    });

    it('starts a fresh schedule at 15 s when a different post is loaded', async () => {
      await mount();
      await advance(50);
      assert.deepEqual(refreshes(), [15, 45]);
      respond = () => edition(OTHER_POST);
      await act(async () => {
        game().retry();
        await settle();
      });
      assert.equal(stateCalls.length, 2);
      assert.equal(game().state?.postId, OTHER_POST);
      await advance(100);
      // The reload at 50 s, then 15 s and 30 s after it: the new post is on its own schedule, not the old post's 60 s wait.
      assert.deepEqual(stateCalls, [0, 50]);
      assert.deepEqual(liveCalls, [15, 45, 65, 95]);
    });
  });

  describe('when the page is hidden and shown', () => {
    it('asks nothing and holds no timer while hidden', async () => {
      await mount();
      await advance(20);
      await setVisible(false);
      assert.equal(live.size, 0);
      await advance(600);
      assert.deepEqual(refreshes(), [15]);
      assert.equal(live.size, 0);
    });

    it('refreshes once on return, ignores flipping back and forth, and carries on from where the schedule was', async () => {
      await mount();
      await advance(20);
      await setVisible(false);
      await advance(600);
      await setVisible(true);
      assert.deepEqual(refreshes(), [15, 620]);
      for (let i = 0; i < 5; i++) {
        await setVisible(false);
        await setVisible(true);
      }
      assert.deepEqual(refreshes(), [15, 620], 'a quick flip refreshes nothing');
      await advance(65);
      // Two refreshes counted, so the next wait is the third, 60 s, whatever the hiding did.
      assert.deepEqual(refreshes(), [15, 620, 680]);
    });

    it('does not refresh on return when the last refresh was under 30 s ago, and waits again', async () => {
      await mount();
      await advance(16);
      await setVisible(false);
      await advance(5);
      await setVisible(true);
      assert.deepEqual(refreshes(), [15]);
      assert.equal(live.size, 1, 'a wait is running again');
      await advance(60);
      assert.deepEqual(refreshes(), [15, 51]);
    });

    it('stops listening when the hook goes away', async () => {
      await mount();
      await advance(20);
      assert.equal(listeners.size, 1, 'one listener while polling');
      await unmount();
      assert.equal(live.size, 0, 'no timer is left');
      assert.equal(listeners.size, 0, 'no listener is left');
      await setVisible(false);
      await setVisible(true);
      await advance(600);
      assert.deepEqual(refreshes(), [15]);
    });
  });

  describe('when polling starts and stops', () => {
    it('does not poll while the player has not played, nor during the reveal, and starts at 15 s once it ends', async () => {
      respond = () => edition(POST, { mine: null });
      await mount();
      await advance(600);
      assert.equal(stateCalls.length, 1, 'an edition nobody has played is not polled');
      assert.equal(liveCalls.length, 0);
      assert.equal(live.size, 0);
      assert.equal(listeners.size, 0);

      await act(async () => {
        game().submit(picks);
        await settle();
      });
      assert.equal(playCalls, 1);
      assert.equal(game().revealing, true);
      assert.ok(game().state?.mine);
      await advance(600);
      assert.equal(stateCalls.length, 1, 'the reveal is not polled either');
      assert.equal(liveCalls.length, 0);
      assert.equal(live.size, 0);

      const revealEnded = seconds();
      await act(async () => {
        game().setRevealing(false);
        await settle();
      });
      await advance(40);
      assert.deepEqual(refreshes(), [revealEnded + 15]);
    });

    it('starts polling when a played result arrives by another road than a play (a reload)', async () => {
      respond = (call) => edition(POST, { mine: call === 0 ? null : mine });
      await mount();
      await advance(100);
      assert.equal(stateCalls.length, 1);
      await act(async () => {
        game().retry();
        await settle();
      });
      assert.equal(game().state?.mine !== null, true);
      await advance(40);
      assert.deepEqual(stateCalls, [0, 100]);
      assert.deepEqual(liveCalls, [115]);
    });

    it('does not poll an edition that was already closed when it loaded', async () => {
      respond = () => edition(POST, { closed: true });
      await mount();
      await advance(600);
      assert.equal(stateCalls.length, 1);
      assert.equal(live.size, 0);
    });
  });
});
