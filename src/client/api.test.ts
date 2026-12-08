import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { ApiError, fetchLiveState, play } from './api.js';
import { NETWORK_MESSAGE, TIMEOUT_MESSAGE } from './errors.js';

// api.ts runs in a browser; give it the two things it reads from `window`.
// The pauses between retries are shortened; the 20 s request timeout is kept.
const realFetch = globalThis.fetch;
let calls = 0;

const install = (script: (call: number, init?: RequestInit) => Promise<Response>) => {
  calls = 0;
  Object.assign(globalThis, {
    window: {
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms === 20_000 ? ms : 0),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    },
    fetch: (_path: string, init?: RequestInit) => script(++calls, init),
  });
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const picks = { picks: [] };

describe('play', () => {
  beforeEach(() => install(() => Promise.resolve(json(200, { postId: 't3_x' }))));
  afterEach(() => { globalThis.fetch = realFetch; });

  it('returns the state on the first try', async () => {
    const state = await play(picks);
    assert.strictEqual(state.postId, 't3_x');
    assert.strictEqual(calls, 1);
  });

  it('retries a server error and then succeeds', async () => {
    install((call) => Promise.resolve(call < 3 ? json(500, { message: 'busy' }) : json(200, { postId: 't3_x' })));
    const state = await play(picks);
    assert.strictEqual(state.postId, 't3_x');
    assert.strictEqual(calls, 3);
  });

  it('retries a dropped connection', async () => {
    install((call) => call === 1 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(json(200, { postId: 't3_x' })));
    await play(picks);
    assert.strictEqual(calls, 2);
  });

  it('gives up after three tries with a readable message', async () => {
    install(() => Promise.reject(new TypeError('Failed to fetch')));
    await assert.rejects(play(picks), (error: unknown) =>
      error instanceof ApiError && error.status === 0 && error.message === NETWORK_MESSAGE);
    assert.strictEqual(calls, 3);
  });

  it('does not retry what the server refused', async () => {
    for (const status of [400, 401, 409]) {
      install(() => Promise.resolve(json(status, { message: 'no' })));
      await assert.rejects(play(picks), (error: unknown) => error instanceof ApiError && error.status === status);
      assert.strictEqual(calls, 1, String(status));
    }
  });

  it('reports a request that was aborted as a readable ApiError with no status', async () => {
    install((_call, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      setTimeout(() => reject(new DOMException('aborted', 'AbortError')), 1);
    }));
    await assert.rejects(play(picks), (error: unknown) =>
      error instanceof ApiError && error.status === 0 && [NETWORK_MESSAGE, TIMEOUT_MESSAGE].includes(error.message));
    assert.strictEqual(calls, 3);
  });
});


describe('fetchLiveState', () => {
  afterEach(() => { globalThis.fetch = realFetch; });

  it('coalesces requests of the same chart mode, but keeps chart and non-chart reads separate', async () => {
    const paths: string[] = [];
    Object.assign(globalThis, {
      window: {
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
        clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
      },
      fetch: (path: string) => {
        paths.push(path);
        return Promise.resolve(json(200, {
          postId: 't3_x', closed: false, players: 1, mine: null, chartCounts: null,
        }));
      },
    });

    const first = fetchLiveState();
    const same = fetchLiveState();
    const withChart = fetchLiveState(true);
    assert.strictEqual(first, same, 'same-mode callers share one in-flight request');
    assert.notStrictEqual(first, withChart, 'chart callers cannot share a response that omits chart counts');
    await Promise.all([first, withChart]);
    assert.deepStrictEqual(paths.sort(), ['/api/game/live', '/api/game/live?chart=1']);
  });
});
