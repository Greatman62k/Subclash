import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  DIRECTION_OPTIONS,
  STAT_OPTIONS,
  WINDOW_OPTIONS,
  crowdTeaseLine,
  headlineOf,
  metricIdFor,
  questionOf,
} from './game.js';
import type { Judge, LastRecap } from './types.js';

const idFor = (judge: Judge): string => metricIdFor(judge);

describe('headlineOf', () => {
  it('reads as a short question for the three original metrics', () => {
    assert.strictEqual(headlineOf({ metric: 'topScore' }), 'Whose #1 post this week scores higher?');
    assert.strictEqual(headlineOf({ metric: 'buzz' }), 'Whose top posts this week drew more comments combined?');
    assert.strictEqual(headlineOf({ metric: 'size' }), 'Which community has more members?');
  });

  it('never drops the direction: lower wins must not read as higher wins', () => {
    const lower = headlineOf({ metric: idFor({ stat: 'bestPost', window: 'month', direction: 'fewer' }) });
    assert.strictEqual(lower, 'Whose #1 post this month scores lower?');
    const fewer = headlineOf({ metric: idFor({ stat: 'totalComments', window: 'day', direction: 'fewer' }) });
    assert.match(fewer, /fewer comments/);
    assert.match(fewer, /today/);
    const newer = headlineOf({ metric: idFor({ stat: 'newestPost', window: 'week', direction: 'fewer' }) });
    assert.match(newer, /newer/);
  });

  it('keeps the word a word stat counts, and its direction', () => {
    const more = headlineOf({ metric: idFor({ stat: 'wordCount', window: 'year', direction: 'more', word: 'pizza' }) });
    assert.strictEqual(more, 'Whose top posts this year say "pizza" more often?');
    const less = headlineOf({ metric: idFor({ stat: 'wordCount', window: 'all', direction: 'fewer', word: 'pizza' }) });
    assert.strictEqual(less, 'Whose top posts of all time say "pizza" less often?');
  });

  it('gives every stat, window and direction a headline that is no longer than the full question', () => {
    for (const stat of STAT_OPTIONS) {
      for (const window of WINDOW_OPTIONS) {
        for (const direction of DIRECTION_OPTIONS) {
          const judge: Judge = { stat: stat.id, window: window.id, direction: direction.id, ...(stat.needsWord ? { word: 'pizza' } : {}) };
          const metric = idFor(judge);
          const headline = headlineOf({ metric });
          const full = questionOf({ metric });
          assert.ok(headline.length > 0 && headline.endsWith('?'), `${metric}: ${headline}`);
          assert.ok(headline.length <= full.length, `${metric}: headline is longer than the question`);
          assert.doesNotMatch(headline, /up to 10 eligible|\(upvotes minus downvotes\)/, metric);
          if (stat.needsWord) assert.match(headline, /pizza/, metric);
        }
      }
    }
  });

  it('falls back to the full question for a stat with no short form or an id it cannot read', () => {
    const active = idFor({ stat: 'activeUsers', window: 'week', direction: 'more' });
    assert.strictEqual(headlineOf({ metric: active }), questionOf({ metric: active }));
    assert.strictEqual(headlineOf({ metric: 'nonsense' }), 'Which community comes out ahead?');
    assert.strictEqual(headlineOf({ metric: 'nonsense', question: 'A stored question?' }), 'A stored question?');
  });
});

describe('crowdTeaseLine', () => {
  const last: LastRecap = { a: 'law', b: 'interesting', winner: 'B', leanA: 36, players: 40 };

  it('says how the crowd split on yesterday\'s closest fight', () => {
    assert.strictEqual(crowdTeaseLine(last), "Yesterday's crowd split 36/64 on law vs interesting.");
  });

  it('stays quiet while too few people played for a split to mean anything', () => {
    assert.strictEqual(crowdTeaseLine({ ...last, players: 1 }), null);
    assert.strictEqual(crowdTeaseLine({ ...last, players: 9 }), null);
    assert.ok(crowdTeaseLine({ ...last, players: 10 }));
  });
});
