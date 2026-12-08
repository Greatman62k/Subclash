import { describe, it } from 'node:test';
import assert from 'node:assert';
import { moodForDay, moodForVerdict } from './mascot-mood.js';

describe('mascot mood for a verdict', () => {
  it('only a Bullseye gets the full celebration', () => {
    assert.strictEqual(moodForVerdict({ label: 'Bullseye', tone: 'great' }), 'hype');
    assert.strictEqual(moodForVerdict({ label: 'Beat the crowd', tone: 'great' }), 'happy');
  });

  it('a good read smirks and a miss is sad', () => {
    for (const label of ['Called it', 'Read the room', 'Dead heat']) {
      assert.strictEqual(moodForVerdict({ label, tone: 'good' }), 'smirk');
    }
    for (const label of ['Not this time', 'The crowd fell for it']) {
      assert.strictEqual(moodForVerdict({ label, tone: 'miss' }), 'sad');
    }
  });
});

describe('mascot mood for the day', () => {
  it('goes all out from 80% of the points, as the gold medals do', () => {
    assert.strictEqual(moodForDay(240, 300), 'hype');
    assert.strictEqual(moodForDay(239, 300), 'happy');
  });

  it('steps down through a grin and a smirk to sad', () => {
    assert.strictEqual(moodForDay(150, 300), 'happy');
    assert.strictEqual(moodForDay(149, 300), 'smirk');
    assert.strictEqual(moodForDay(90, 300), 'smirk');
    assert.strictEqual(moodForDay(89, 300), 'sad');
    assert.strictEqual(moodForDay(0, 300), 'sad');
  });

  it('copes with a zero maximum', () => {
    assert.strictEqual(moodForDay(0, 0), 'sad');
  });
});
