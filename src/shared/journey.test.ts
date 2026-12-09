import assert from 'node:assert/strict';
import { BATTLES_PER_DAY, MAX_TOTAL_EVER, SHOWDOWN_FROM_DAY, maxTotalFor } from './game.js';
import {
  battleDetails,
  battleProgress,
  isBattleDetails,
  isTutorialDetails,
  tutorialDetails,
  TUTORIAL_EVENTS,
  journeyOutcome,
  MAX_JOURNEY_SCORE,
} from './journey.js';

assert.strictEqual(BATTLES_PER_DAY, 3, 'the milestones below assume three battles');

// Progress never reaches 1.0 on a lock; the result screen owns the end.
assert.deepStrictEqual([1, 2, 3].map(battleProgress), [0.25, 0.5, 0.75]);
assert.strictEqual(battleProgress(0), 0);
assert.strictEqual(battleProgress(99), 0.75);
assert.strictEqual(battleProgress(-4), 0);
assert.strictEqual(battleProgress(Number.NaN), 0);

assert.strictEqual(battleDetails(2), 'battle_2');
for (const n of [1, 2, 3]) assert.ok(isBattleDetails(battleDetails(n)));
for (const bad of ['battle_0', 'battle_4', 'battle_', 'battle_1x', 'u/someone', 'Battle_1', ' battle_1', '']) {
  assert.ok(!isBattleDetails(bad), `rejects ${JSON.stringify(bad)}`);
}

// The quick guide's three outcomes, and nothing else.
assert.deepStrictEqual(TUTORIAL_EVENTS.map(tutorialDetails), ['tutorial_shown', 'tutorial_skipped', 'tutorial_completed']);
for (const event of TUTORIAL_EVENTS) assert.ok(isTutorialDetails(tutorialDetails(event)));
for (const bad of ['tutorial_', 'tutorial_replayed', 'Tutorial_shown', 'battle_1', 'u/someone', '']) {
  assert.ok(!isTutorialDetails(bad), `rejects ${JSON.stringify(bad)}`);
}

const hit = { correct: true };
const miss = { correct: false };
assert.deepStrictEqual(journeyOutcome([hit, hit, hit], 280), { win: true, score: 280 });
assert.deepStrictEqual(journeyOutcome([hit, hit, miss], 150), { win: true, score: 150 });
assert.deepStrictEqual(journeyOutcome([hit, miss, miss], 90), { win: false, score: 90 });
assert.deepStrictEqual(journeyOutcome([miss, miss, miss], 0), { win: false, score: 0 });
assert.strictEqual(journeyOutcome([hit], 12.6).score, 13, 'scores are whole numbers');
assert.strictEqual(journeyOutcome([hit], 9999).score, MAX_JOURNEY_SCORE);
// A Showdown day pays up to 400, and a top score must be reported as it is, not flattened to 300.
assert.strictEqual(MAX_JOURNEY_SCORE, MAX_TOTAL_EVER);
assert.deepStrictEqual(journeyOutcome([hit, hit, hit], 400), { win: true, score: 400 });
assert.strictEqual(journeyOutcome([hit, hit, hit], maxTotalFor(SHOWDOWN_FROM_DAY)).score, maxTotalFor(SHOWDOWN_FROM_DAY));
assert.strictEqual(journeyOutcome([hit], -5).score, 0);
assert.strictEqual(journeyOutcome([hit], Number.NaN).score, 0);

console.log('journey: ok');
