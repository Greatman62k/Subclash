import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  ApiError,
  NETWORK_MESSAGE,
  TIMEOUT_MESSAGE,
  isClosedError,
  isLoggedOutError,
  isTransientError,
  jittered,
  networkError,
  postFailure,
  retryDelayMs,
} from './errors.js';
import { errorMessage } from './format.js';

describe('errorMessage', () => {
  it('keeps the server message of an ApiError', () => {
    assert.strictEqual(errorMessage(new ApiError('Play the game first', 400)), 'Play the game first');
  });

  it('never shows the browser text of a failed or aborted request', () => {
    const aborted = new Error('signal is aborted without reason');
    aborted.name = 'AbortError';
    assert.strictEqual(errorMessage(aborted), TIMEOUT_MESSAGE);
    assert.strictEqual(errorMessage(new TypeError('Failed to fetch')), NETWORK_MESSAGE);
    assert.strictEqual(errorMessage(new TypeError('Load failed')), NETWORK_MESSAGE);
  });

  it('has a fallback for things that are not errors', () => {
    assert.strictEqual(errorMessage('boom'), 'Something went wrong. Try again.');
  });
});

describe('networkError', () => {
  it('says which of the two it was, with status 0', () => {
    assert.deepStrictEqual([networkError(true).message, networkError(true).status], [TIMEOUT_MESSAGE, 0]);
    assert.deepStrictEqual([networkError(false).message, networkError(false).status], [NETWORK_MESSAGE, 0]);
  });
});

describe('status checks', () => {
  it('knows logged out and closed', () => {
    assert.ok(isLoggedOutError(new ApiError('x', 401)));
    assert.ok(!isLoggedOutError(new ApiError('x', 403)));
    assert.ok(isClosedError(new ApiError('x', 409)));
    assert.ok(!isClosedError(new Error('x')));
  });

  it('retries only what can pass on its own', () => {
    for (const status of [0, 425, 429, 500, 502, 503]) assert.ok(isTransientError(new ApiError('x', status)), String(status));
    for (const status of [400, 401, 403, 404, 409]) assert.ok(!isTransientError(new ApiError('x', status)), String(status));
    assert.ok(isTransientError(new TypeError('Failed to fetch')));
  });
});

describe('postFailure', () => {
  const kind = (status: number) => postFailure(new ApiError('x', status));

  it('offers the copy fallback only when the server says nothing was posted', () => {
    assert.strictEqual(kind(403), 'not-enabled');
  });

  it('is unsure, so never tells the player to paste a second copy, when the comment may exist', () => {
    for (const status of [0, 425, 500, 503]) assert.strictEqual(kind(status), 'unsure', String(status));
    assert.strictEqual(postFailure(new TypeError('Failed to fetch')), 'unsure');
  });

  it('shows the server message for a refusal, and asks to log in on 401', () => {
    for (const status of [400, 404, 409]) assert.strictEqual(kind(status), 'rejected', String(status));
    assert.strictEqual(kind(401), 'login');
  });
});

describe('retryDelayMs and jittered', () => {
  it('doubles per retry and spreads by half either way', () => {
    assert.strictEqual(retryDelayMs(1, () => 0.5), 400);
    assert.strictEqual(retryDelayMs(2, () => 0.5), 800);
    assert.strictEqual(retryDelayMs(1, () => 0), 200);
    assert.strictEqual(retryDelayMs(1, () => 1), 600);
  });

  it('keeps a poll within 20 percent of its base and not all equal', () => {
    assert.ok(Math.abs(jittered(15_000, 0.2, () => 0) - 12_000) < 1e-6);
    assert.ok(Math.abs(jittered(15_000, 0.2, () => 1) - 18_000) < 1e-6);
    assert.ok(Math.abs(jittered(15_000, 0.2, () => 0.5) - 15_000) < 1e-6);
    const waits = new Set(Array.from({ length: 50 }, () => jittered(15_000)));
    assert.ok(waits.size > 40);
  });
});
