import { describe, it } from 'node:test';
import assert from 'node:assert';
import { formatCountdownSeconds, isSupersededEdition, liveEditionAt, msUntilNextClash, nextClashAt, nextClashLine } from './days.js';
import { LAUNCH_DATE_UTC, POST_HOUR_UTC } from './constants.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

describe('formatCountdownSeconds', () => {
  it('shows hours, minutes and seconds, dropping a leading unit that is zero', () => {
    assert.strictEqual(formatCountdownSeconds(5 * HOUR + 12 * MINUTE + 3 * SECOND), '5h 12m 3s');
    assert.strictEqual(formatCountdownSeconds(12 * MINUTE + 3 * SECOND), '12m 3s');
    assert.strictEqual(formatCountdownSeconds(42 * SECOND), '42s');
  });

  it('keeps a zero unit in the middle', () => {
    assert.strictEqual(formatCountdownSeconds(2 * HOUR + 5 * SECOND), '2h 0m 5s');
    assert.strictEqual(formatCountdownSeconds(HOUR), '1h 0m 0s');
    assert.strictEqual(formatCountdownSeconds(MINUTE), '1m 0s');
  });

  it('rounds a part second up, so the last second reads 1s and never 0s early', () => {
    assert.strictEqual(formatCountdownSeconds(1), '1s');
    assert.strictEqual(formatCountdownSeconds(999), '1s');
    assert.strictEqual(formatCountdownSeconds(1001), '2s');
    assert.strictEqual(formatCountdownSeconds(MINUTE + 1), '1m 1s');
  });

  it('is 0s at zero and never negative', () => {
    assert.strictEqual(formatCountdownSeconds(0), '0s');
    assert.strictEqual(formatCountdownSeconds(-5 * SECOND), '0s');
  });

  it('can show a whole day, which is the longest wait there is', () => {
    assert.strictEqual(formatCountdownSeconds(24 * HOUR), '24h 0m 0s');
  });
});

describe('nextClashLine', () => {
  it('reads as a countdown while time is left', () => {
    assert.strictEqual(nextClashLine(5 * HOUR + 12 * MINUTE + 3 * SECOND), 'Next clash in 5h 12m 3s.');
    assert.strictEqual(nextClashLine(1), 'Next clash in 1s.');
  });

  it('says the next clash is live at zero and after, instead of a fresh 24 hours', () => {
    assert.strictEqual(nextClashLine(0), 'The next clash is live.');
    assert.strictEqual(nextClashLine(-3 * SECOND), 'The next clash is live.');
  });

  it('is what a card sees when it counts to a moment fixed up front', () => {
    // The card fixes its target when it opens. Re-asking "how long until the next
    // clash" at the post hour would wrap to a full day; counting to the fixed
    // target does not.
    const opened = new Date(Date.UTC(2026, 11, 5, 13, 59, 58));
    const target = nextClashAt(opened).getTime();
    const atPostHour = new Date(target);
    assert.strictEqual(nextClashLine(target - opened.getTime()), 'Next clash in 2s.');
    assert.strictEqual(nextClashLine(target - atPostHour.getTime()), 'The next clash is live.');
    assert.strictEqual(nextClashLine(msUntilNextClash(atPostHour)), 'Next clash in 24h 0m 0s.', 'the wrap the card avoids');
  });
});

describe('liveEditionAt and isSupersededEdition', () => {
  // Edition #1 goes up on the launch date at POST_HOUR_UTC; each later one a day on.
  const postAt = (edition: number, plusMs = 0): Date => {
    const [y, m, d] = LAUNCH_DATE_UTC.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d + edition - 1, POST_HOUR_UTC) + plusMs);
  };

  it('names the edition that went up at the latest post hour', () => {
    assert.strictEqual(liveEditionAt(postAt(6)), 6);
    assert.strictEqual(liveEditionAt(postAt(6, 23 * HOUR)), 6);
    assert.strictEqual(liveEditionAt(postAt(6, -1)), 5, 'one ms before the post, the old one is still live');
  });

  it('is false for the live edition and any newer or test edition', () => {
    const now = postAt(6, 4 * HOUR);
    assert.strictEqual(isSupersededEdition(6, now), false);
    assert.strictEqual(isSupersededEdition(7, now), false);
    assert.strictEqual(isSupersededEdition(900, now), false);
  });

  it('is true once a newer edition is live, so its card stops counting down', () => {
    const now = postAt(6, 4 * HOUR);
    assert.strictEqual(isSupersededEdition(5, now), true);
    assert.strictEqual(isSupersededEdition(1, now), true);
  });

  it('flips at the post hour: yesterday\'s card is current until the new post goes up', () => {
    assert.strictEqual(isSupersededEdition(5, postAt(6, -1)), false);
    assert.strictEqual(isSupersededEdition(5, postAt(6)), true);
  });
});
