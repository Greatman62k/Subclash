import assert from 'node:assert/strict';
import { telemetryRoutes } from './telemetry.js';

const post = (path: string, body?: unknown, raw?: string) =>
  telemetryRoutes.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

const INVALID = 'JOURNEY_RECEIPT_INVALID';

// Bad input is rejected with 400 before anything is sent to Reddit.
for (const [path, body, why] of [
  ['/journey/progress', { journeyId: 'j', progress: 2 }, 'progress out of range'],
  ['/journey/progress', { journeyId: 'j', progress: 0.5, action: 'u/someone' }, 'free-text action'],
  ['/journey/progress', { journeyId: 'j', progress: 0.5, action: 'tutorial', actionDetails: 'tutorial_replayed' }, 'unknown tutorial outcome'],
  ['/journey/end', { journeyId: 'j', game: { win: true, score: 9999 } }, 'score out of range'],
  ['/journey/end', {}, 'missing id'],
] as const) {
  const res = await post(path, body);
  assert.strictEqual(res.status, 400, why);
  const json = (await res.json()) as { error: string; receipt: { status: string } };
  assert.strictEqual(json.receipt.status, INVALID, why);
}
const garbage = await post('/journey/progress', undefined, '{not json');
assert.strictEqual(garbage.status, 400, 'unparseable body');

// Only the four events the game sends are served.
assert.strictEqual((await post('/journey/interaction', { action: 'x' })).status, 404);

// A Reddit-side failure (no Devvit runtime in this test) becomes a clean 500
// with a receipt. It must never throw out of the route.
for (const [path, body] of [
  ['/journey/app-ready', undefined],
  ['/journey/start', undefined],
  ['/journey/progress', { journeyId: 'j', progress: 0.25, action: 'battle_locked', actionDetails: 'battle_1' }],
  ['/journey/progress', { journeyId: 'j', progress: 0.25, action: 'tutorial', actionDetails: 'tutorial_skipped' }],
  ['/journey/end', { journeyId: 'j', complete: true, game: { win: true, score: 200 } }],
] as const) {
  const res = await post(path, body);
  assert.strictEqual(res.status, 500, `${path} without a runtime`);
  const json = (await res.json()) as { error: string; receipt: { status: string } };
  assert.strictEqual(json.error, 'Internal server error');
  assert.ok(json.receipt, 'receipt present');
}

console.log('telemetry routes: ok');
