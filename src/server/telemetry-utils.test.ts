import assert from 'node:assert/strict';
import { parseEndEvent, parseProgressEvent } from './telemetry-utils.js';

const ok = (r: ReturnType<typeof parseProgressEvent | typeof parseEndEvent>) => {
  assert.ok('value' in r, JSON.stringify(r));
  return r.value;
};
const bad = (r: ReturnType<typeof parseProgressEvent | typeof parseEndEvent>, why: string) =>
  assert.ok('error' in r, `should reject: ${why}`);

// progress: the events the client really sends
assert.deepStrictEqual(
  ok(parseProgressEvent({ journeyId: 'j1', progress: 0.25, action: 'battle_locked', actionDetails: 'battle_1' })),
  { journeyId: 'j1', progress: 0.25, action: 'battle_locked', actionDetails: 'battle_1' }
);
assert.deepStrictEqual(ok(parseProgressEvent({ journeyId: 'j1', progress: 0 })), { journeyId: 'j1', progress: 0 });
assert.deepStrictEqual(ok(parseProgressEvent({ journeyId: 'j1', progress: 1 })), { journeyId: 'j1', progress: 1 });

// progress: the quick guide's outcomes
for (const details of ['tutorial_shown', 'tutorial_skipped', 'tutorial_completed']) {
  assert.deepStrictEqual(
    ok(parseProgressEvent({ journeyId: 'j1', progress: 0.25, action: 'tutorial', actionDetails: details })),
    { journeyId: 'j1', progress: 0.25, action: 'tutorial', actionDetails: details }
  );
}

// progress: malformed or out of range
bad(parseProgressEvent(null), 'null body');
bad(parseProgressEvent([]), 'array body');
bad(parseProgressEvent({ progress: 0.5 }), 'missing id');
bad(parseProgressEvent({ journeyId: '   ', progress: 0.5 }), 'blank id');
bad(parseProgressEvent({ journeyId: 'x'.repeat(201), progress: 0.5 }), 'huge id');
bad(parseProgressEvent({ journeyId: 'j', progress: '0.5' }), 'string progress');
bad(parseProgressEvent({ journeyId: 'j', progress: 1.01 }), 'progress > 1');
bad(parseProgressEvent({ journeyId: 'j', progress: -0.1 }), 'progress < 0');
bad(parseProgressEvent({ journeyId: 'j', progress: Number.NaN }), 'NaN progress');

// progress: nothing but our own fixed strings may be reported (no personal data)
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, action: 'u/someone_name' }), 'free-text action');
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, action: 'battle_locked', actionDetails: 'u/someone_name' }), 'free-text details');
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, actionDetails: 'battle_4' }), 'battle number out of range');
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, actionDetails: 7 }), 'non-string details');
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, action: 'tutorial', actionDetails: 'battle_1' }), 'battle details on the tutorial action');
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, action: 'battle_locked', actionDetails: 'tutorial_shown' }), 'tutorial details on the battle action');
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, action: 'tutorial', actionDetails: 'tutorial_replayed' }), 'unknown tutorial outcome');
bad(parseProgressEvent({ journeyId: 'j', progress: 0.5, actionDetails: 'tutorial_shown' }), 'tutorial details with no action');
const extra = ok(parseProgressEvent({ journeyId: 'j', progress: 0.5, username: 'someone' }));
assert.ok(!('username' in extra), 'unknown fields are dropped');

// end
assert.deepStrictEqual(
  ok(parseEndEvent({ journeyId: 'j1', complete: true, game: { win: true, score: 240 } })),
  { journeyId: 'j1', complete: true, game: { win: true, score: 240 } }
);
assert.deepStrictEqual(ok(parseEndEvent({ journeyId: 'j1' })), { journeyId: 'j1', complete: false });
bad(parseEndEvent({ complete: true }), 'missing id');
bad(parseEndEvent({ journeyId: 'j', complete: 'yes' }), 'non-boolean complete');
bad(parseEndEvent({ journeyId: 'j', game: 'won' }), 'non-object game');
bad(parseEndEvent({ journeyId: 'j', game: { score: 10 } }), 'missing win');
bad(parseEndEvent({ journeyId: 'j', game: { win: true } }), 'missing score');
// A Showdown day pays up to 400, so 400 is a real score and must be accepted.
assert.deepStrictEqual(
  ok(parseEndEvent({ journeyId: 'j', complete: true, game: { win: true, score: 400 } })),
  { journeyId: 'j', complete: true, game: { win: true, score: 400 } }
);
bad(parseEndEvent({ journeyId: 'j', game: { win: true, score: 401 } }), 'score above the most a day can pay');
bad(parseEndEvent({ journeyId: 'j', game: { win: true, score: -1 } }), 'negative score');
bad(parseEndEvent({ journeyId: 'j', game: { win: true, score: 1.5 } }), 'fractional score');
const endExtra = ok(parseEndEvent({ journeyId: 'j', game: { win: false, score: 0, name: 'someone' } }));
assert.ok(!('name' in (endExtra as { game: object }).game), 'unknown game fields are dropped');

console.log('telemetry-utils: ok');
