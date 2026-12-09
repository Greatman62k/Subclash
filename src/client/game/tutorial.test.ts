import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  createTutorial,
  isKnownPlayer,
  nextTutorialStep,
  scoringLine,
  tutorialStepNumber,
  tutorialText,
  type KnownPlayerState,
  type TutorialStore,
} from './tutorial.js';

const newPlayer: KnownPlayerState = {
  bests: { day: 0, streak: 0, perfect: 0, broke: [] },
  streak: { count: 0, atRisk: false },
  xp: null,
};

/** A store that works, with a view of what it holds. */
const memoryStore = () => {
  const data = new Map<string, string>();
  const store: TutorialStore = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
  return { store, data };
};

/** A store that throws on every call, as a webview with storage blocked does. */
const blockedStore: TutorialStore = {
  getItem: () => {
    throw new DOMException('denied', 'SecurityError');
  },
  setItem: () => {
    throw new DOMException('denied', 'SecurityError');
  },
};

describe('isKnownPlayer', () => {
  it('is false for a player with nothing on record', () => {
    assert.strictEqual(isKnownPlayer(newPlayer), false);
    assert.strictEqual(isKnownPlayer({ ...newPlayer, xp: { banked: 0, counted: false } }), false);
  });

  it('is true for any sign the server has seen them play', () => {
    assert.strictEqual(isKnownPlayer({ ...newPlayer, bests: { ...newPlayer.bests, day: 120 } }), true);
    assert.strictEqual(isKnownPlayer({ ...newPlayer, bests: { ...newPlayer.bests, streak: 2 } }), true);
    assert.strictEqual(isKnownPlayer({ ...newPlayer, streak: { count: 3, atRisk: true } }), true);
    assert.strictEqual(isKnownPlayer({ ...newPlayer, xp: { banked: 80, counted: false } }), true);
  });
});

describe('the guide', () => {
  it('shows to a new player on a device that has not seen it', () => {
    const { store } = memoryStore();
    assert.strictEqual(createTutorial(() => store).shouldShow(newPlayer), true);
  });

  it('never shows to a player the server already knows, even with no key stored', () => {
    const { store, data } = memoryStore();
    const known = { ...newPlayer, streak: { count: 3, atRisk: false } };
    assert.strictEqual(createTutorial(() => store).shouldShow(known), false);
    assert.strictEqual(data.size, 0, 'looking must not write anything');
  });

  it('stays gone once finished, in storage and across a new page load', () => {
    const { store, data } = memoryStore();
    createTutorial(() => store).markDone();
    assert.strictEqual(data.get('subclash:tutorial:v1'), 'done');
    assert.strictEqual(createTutorial(() => store).shouldShow(newPlayer), false);
  });

  it('with storage blocked, shows on a fresh load but not again after it is finished or skipped', () => {
    const t = createTutorial(() => blockedStore);
    assert.strictEqual(t.shouldShow(newPlayer), true);
    t.markDone();
    assert.strictEqual(t.shouldShow(newPlayer), false);
    // A new page load starts from nothing again: a new player sees it once more.
    assert.strictEqual(createTutorial(() => blockedStore).shouldShow(newPlayer), true);
  });

  it('with storage blocked, a player who has played since no longer sees it on any load', () => {
    const played = { ...newPlayer, bests: { ...newPlayer.bests, day: 270 }, streak: { count: 1, atRisk: true } };
    assert.strictEqual(createTutorial(() => blockedStore).shouldShow(played), false);
  });

  it('does not throw when the store itself cannot be reached', () => {
    const t = createTutorial(() => {
      throw new Error('no window');
    });
    assert.strictEqual(t.shouldShow(newPlayer), true);
    assert.doesNotThrow(() => t.markDone());
    assert.strictEqual(t.shouldShow(newPlayer), false);
  });
});

describe('the guide steps', () => {
  it('moves tap a side, then move the slider, then lock in', () => {
    assert.strictEqual(nextTutorialStep('winner', 'picked'), 'crowd');
    assert.strictEqual(nextTutorialStep('crowd', 'guessed'), 'lock');
    assert.strictEqual(nextTutorialStep('lock', 'locked'), null);
  });

  it('does not skip ahead: a slider move on step 1 or a lock before step 3 changes nothing but the lock', () => {
    assert.strictEqual(nextTutorialStep('winner', 'guessed'), 'winner');
    assert.strictEqual(nextTutorialStep('crowd', 'picked'), 'crowd', 'changing the pick stays on step 2');
    assert.strictEqual(nextTutorialStep('lock', 'picked'), 'lock', 'changing the pick stays on step 3');
    assert.strictEqual(nextTutorialStep('lock', 'guessed'), 'lock', 'moving the slider again stays on step 3');
  });

  it('is inert once the guide is gone', () => {
    for (const action of ['picked', 'guessed', 'locked'] as const) {
      assert.strictEqual(nextTutorialStep(null, action), null);
    }
  });

  it('numbers the steps 1 to 3', () => {
    assert.deepStrictEqual((['winner', 'crowd', 'lock'] as const).map(tutorialStepNumber), [1, 2, 3]);
  });

  it('says the scoring in practice only, where there is no reveal to teach it', () => {
    assert.ok(!tutorialText('lock').includes('Bullseye'));
    assert.ok(tutorialText('lock', true).includes('Bullseye'));
    assert.ok(!tutorialText('winner', true).includes('Bullseye'));
  });
});

describe('the scoring line', () => {
  it('names what the call and the crowd read are worth, and the Bullseye rule', () => {
    assert.strictEqual(
      scoringLine(),
      'Your call is worth 40. Your crowd read is worth up to 60, and within 5 of the crowd is a Bullseye.'
    );
  });

  it('doubles for a Showdown', () => {
    assert.ok(scoringLine(2).startsWith('Your call is worth 80. Your crowd read is worth up to 120'));
  });
});

describe('teaching the scoring once', () => {
  it('is for a new player who has started a battle, and only until it has been shown', () => {
    const { store, data } = memoryStore();
    const t = createTutorial(() => store);
    assert.strictEqual(t.shouldTeachScoring(), false, 'nothing is due before a battle is on screen');
    t.armScoring(newPlayer);
    assert.strictEqual(t.shouldTeachScoring(), true);
    t.markScoringTaught();
    assert.strictEqual(t.shouldTeachScoring(), false);
    assert.strictEqual(data.get('subclash:scoring-line:v1'), 'done');
    t.armScoring(newPlayer);
    assert.strictEqual(t.shouldTeachScoring(), false, 'arming again after it was taught does nothing');
  });

  it('never arms for a player the server already knows', () => {
    const { store, data } = memoryStore();
    const t = createTutorial(() => store);
    t.armScoring({ ...newPlayer, streak: { count: 3, atRisk: false } });
    assert.strictEqual(t.shouldTeachScoring(), false);
    assert.strictEqual(data.size, 0, 'looking must not write anything');
  });

  it('is not repeated on a device that has already shown it, and is independent of the guide', () => {
    const { store } = memoryStore();
    createTutorial(() => store).markScoringTaught();
    const later = createTutorial(() => store);
    later.armScoring(newPlayer);
    assert.strictEqual(later.shouldTeachScoring(), false);
    // Finishing the guide does not use up the scoring line, nor the other way round.
    const fresh = memoryStore();
    const t = createTutorial(() => fresh.store);
    t.markDone();
    t.armScoring(newPlayer);
    assert.strictEqual(t.shouldTeachScoring(), true);
  });

  it('with storage blocked, shows once on this load and not again', () => {
    const t = createTutorial(() => blockedStore);
    t.armScoring(newPlayer);
    assert.strictEqual(t.shouldTeachScoring(), true);
    assert.doesNotThrow(() => t.markScoringTaught());
    t.armScoring(newPlayer);
    assert.strictEqual(t.shouldTeachScoring(), false);
  });
});
