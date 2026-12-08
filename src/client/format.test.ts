import { describe, it } from 'node:test';
import assert from 'node:assert';
import { badgeHintLine, pitchLiveLine, pitchRecordLine, pitchStatusText, redditUrl } from './format.js';

describe('badgeHintLine', () => {
  it('sets the first badge as a goal for a new player', () => {
    assert.strictEqual(badgeHintLine({ count: 0, atRisk: false }), 'Play 3 days in a row for Regular.');
  });
  it('says today earns a badge when the streak is one short', () => {
    assert.strictEqual(
      badgeHintLine({ count: 2, atRisk: true }),
      '2-day streak on the line. Play today to earn Regular.'
    );
    assert.strictEqual(badgeHintLine({ count: 6, atRisk: true }), '6-day streak on the line. Play today to earn Loyal.');
  });
  it('counts the days left while the streak is on the line', () => {
    assert.strictEqual(badgeHintLine({ count: 4, atRisk: true }), '4-day streak on the line. 3 more for Loyal.');
  });
  it('has nothing to chase once every badge is earned, except a streak at risk', () => {
    assert.strictEqual(badgeHintLine({ count: 14, atRisk: false }), null);
    assert.strictEqual(badgeHintLine({ count: 20, atRisk: true }), '20-day streak on the line.');
  });
});

describe('pitchLiveLine', () => {
  it('says live before the edition closes and ran after', () => {
    assert.strictEqual(pitchLiveLine({ a: 'cats', b: 'dogs' }, false), 'Your pitch is live today: cats vs dogs.');
    assert.strictEqual(pitchLiveLine({ a: 'cats', b: 'dogs' }, true), 'Your pitch ran in this edition: cats vs dogs.');
  });
});

describe('pitchStatusText', () => {
  const waiting = { commentId: 't1_c', ranIn: null, ranPostId: null, decided: false, bonusXp: 0 };
  const picked = { commentId: 't1_c', ranIn: 13, ranPostId: 't3_next', decided: true, bonusXp: 100 };
  it('says a picked pitch ran, and in which edition', () => {
    const r = pitchStatusText(picked, false);
    assert.strictEqual(r.picked, true);
    assert.strictEqual(r.title, 'Your pitch was picked!');
    assert.match(r.body, /#13/);
  });
  it('says how much bonus XP a picked pitch banked', () => {
    assert.match(pitchStatusText(picked, false).body, /\+100 XP banked\./);
  });
  it('claims no XP when none was banked', () => {
    const r = pitchStatusText({ ...picked, bonusXp: 0 }, false);
    assert.strictEqual(r.picked, true);
    assert.doesNotMatch(r.body, /XP/);
  });
  it('keeps a picked pitch picked after the edition closes', () => {
    assert.strictEqual(pitchStatusText(picked, true).picked, true);
  });
  it('waits for a moderator while the edition is open and nothing is decided', () => {
    const r = pitchStatusText(waiting, false);
    assert.strictEqual(r.picked, false);
    assert.match(r.body, /moderator must approve/);
    assert.match(r.body, /upvoted/);
  });
  it('does not call a pitch lost just because the edition closed', () => {
    const r = pitchStatusText(waiting, true);
    assert.doesNotMatch(r.body, /Not picked/);
    assert.match(r.body, /Waiting/);
  });
  it('says not picked only once the next edition is out without it', () => {
    const decided = { ...waiting, decided: true };
    assert.match(pitchStatusText(decided, false).body, /Not picked for the next edition/);
    assert.match(pitchStatusText(decided, true).body, /Not picked for the next edition/);
  });
  it('falls back to waiting when the status is unknown', () => {
    assert.strictEqual(pitchStatusText(null, false).picked, false);
    assert.doesNotMatch(pitchStatusText(null, false).body, /Not picked/);
  });
});

describe('redditUrl', () => {
  it('builds a comment link and strips Reddit id prefixes', () => {
    assert.strictEqual(redditUrl('cats', 't3_abc', 't1_def'), 'https://www.reddit.com/r/cats/comments/abc/_/def/');
  });
  it('builds a post link, with or without a subreddit', () => {
    assert.strictEqual(redditUrl('cats', 't3_abc'), 'https://www.reddit.com/r/cats/comments/abc/');
    assert.strictEqual(redditUrl('', 't3_abc'), 'https://www.reddit.com/comments/abc/');
  });
});

describe('pitchRecordLine', () => {
  it('is null before a first pitch', () => {
    assert.strictEqual(pitchRecordLine({ pitched: 0, picked: 0 }), null);
  });
  it('states how many were sent and picked', () => {
    assert.strictEqual(pitchRecordLine({ pitched: 4, picked: 2 }), 'Your pitches: 4 sent, 2 picked.');
    assert.strictEqual(pitchRecordLine({ pitched: 1, picked: 0 }), 'Your pitches: 1 sent, 0 picked.');
  });
});
