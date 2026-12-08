import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  WINDOW_OPTIONS,
  canonicalMetricId,
  describeJudge,
  formatPitch,
  infoFor,
  parseJudgeLabel,
  parseMetricId,
  parsePitch,
  windowOfMetric,
} from '../shared/game.js';
import type { Judge, StatId, Window } from '../shared/game.js';
import { resolvePairing } from './core/reddit-data.js';
import type { Fighter } from './core/reddit-data.js';
import { daysSince } from './core/reddit-data/fighter.js';

const fighter = (
  name: string,
  extra: { ageDays?: number | null; active?: number | null; posts?: { ageDays?: number }[]; subscribers?: number } = {}
): Fighter => ({
  name,
  id: undefined,
  subscribers: extra.subscribers ?? 500,
  window: 'week',
  posts: (extra.posts ?? []).map((post, i) => ({ score: 10, comments: 1, title: `Post ${i}`, ...post })),
  top: null,
  ...(extra.ageDays !== undefined ? { ageDays: extra.ageDays } : {}),
  ...(extra.active !== undefined ? { active: extra.active } : {}),
});

const loaderFor = (...fighters: Fighter[]) => async (name: string, _window?: Window): Promise<Fighter | null> =>
  fighters.find((f) => f.name === name) ?? null;

const battleFor = (a: Fighter, b: Fighter, metric: string) =>
  resolvePairing({ a: a.name, b: b.name, metric, seed: 50 }, 'someone', loaderFor(a, b));

describe('the hour and all windows', () => {
  it('are offered, in order, and read back', () => {
    assert.deepStrictEqual(
      WINDOW_OPTIONS.map((option) => option.id),
      ['hour', 'day', 'week', 'month', 'year', 'all']
    );
    assert.strictEqual(windowOfMetric('bestPost:hour:more'), 'hour');
    assert.strictEqual(windowOfMetric('totalScore:all:fewer'), 'all');
  });

  it('round-trip through the id and the comment line for every stat', () => {
    const stats: StatId[] = [
      'bestPost', 'totalScore', 'avgScore', 'mostDiscussed', 'totalComments', 'avgComments',
      'members', 'wordCount', 'newestPost', 'oldestPost', 'communityAge', 'activeUsers',
    ];
    const windows: Window[] = ['hour', 'day', 'week', 'month', 'year', 'all'];
    for (const stat of stats) {
      for (const window of windows) {
        for (const direction of ['more', 'fewer'] as const) {
          const judge: Judge = { stat, window, direction, ...(stat === 'wordCount' ? { word: 'pizza' } : {}) };
          const id = canonicalMetricId(`${stat}:${window}:${direction}${stat === 'wordCount' ? ':pizza' : ''}`);
          assert.ok(id, `${stat} ${window} ${direction}`);
          assert.strictEqual(parseJudgeLabel(describeJudge(judge)), id);
          const pitch = { a: 'cats', b: 'dogs', metric: id };
          assert.deepStrictEqual(parsePitch(formatPitch(pitch)), pitch);
        }
      }
    }
  });

  it('a stat the window ignores is always the week id', () => {
    assert.strictEqual(canonicalMetricId('communityAge:all:more'), 'communityAge:week:more');
    assert.strictEqual(canonicalMetricId('activeUsers:hour:fewer'), 'activeUsers:week:fewer');
  });

  it('the original ids stay the same', () => {
    assert.strictEqual(canonicalMetricId('bestPost:week:more'), 'topScore');
    assert.strictEqual(canonicalMetricId('totalComments:week:more'), 'buzz');
    assert.strictEqual(canonicalMetricId('members:week:more'), 'size');
  });
});

describe('daysSince', () => {
  const now = Date.UTC(2026, 11, 6, 12);
  it('gives whole days, rounding down', () => {
    assert.strictEqual(daysSince(new Date(now - 10.9 * 86_400_000), now, 0), 10);
  });
  it('gives one decimal for posts', () => {
    assert.strictEqual(daysSince(new Date(now - 1.26 * 86_400_000), now, 1), 1.3);
    assert.strictEqual(daysSince(new Date(now - 3_600_000), now, 1), 0);
  });
  it('reads a number or an ISO string too', () => {
    assert.strictEqual(daysSince(now - 2 * 86_400_000, now, 0), 2);
    assert.strictEqual(daysSince(new Date(now - 2 * 86_400_000).toISOString(), now, 0), 2);
  });
  it('is null for no date, a bad date or one in the future', () => {
    for (const bad of [undefined, null, 'soon', Number.NaN, {}, new Date(now + 1000)]) {
      assert.strictEqual(daysSince(bad, now, 0), null);
    }
  });
});

describe('age battles', () => {
  it('judges the newest top post by its age, and the direction picks older or newer', async () => {
    const fresh = fighter('fresh', { posts: [{ ageDays: 0.4 }, { ageDays: 3 }] });
    const stale = fighter('stale', { posts: [{ ageDays: 2.5 }, { ageDays: 6 }] });
    const older = await battleFor(fresh, stale, 'newestPost:week:more');
    assert.ok(older);
    assert.deepStrictEqual([older.statA, older.statB, older.winner], [0.4, 2.5, 'B']);
    assert.match(older.question ?? '', /newest top post of the past week is older\?/);
    assert.match(older.unit ?? '', /^days since/);
    const newer = await battleFor(fresh, stale, 'newestPost:week:fewer');
    // "Fewer" needs 8 eligible posts, so two posts leave the number missing.
    assert.strictEqual(newer, null);
  });

  it('judges the oldest top post by the oldest age', async () => {
    const ten = (age: number) => Array.from({ length: 10 }, (_, i) => ({ ageDays: age - i * 0.1 }));
    const a = fighter('aaa', { posts: ten(40) });
    const b = fighter('bbb', { posts: ten(300) });
    const battle = await battleFor(a, b, 'oldestPost:year:fewer');
    assert.ok(battle);
    assert.deepStrictEqual([battle.statA, battle.statB, battle.winner], [40, 300, 'A']);
    assert.match(battle.question ?? '', /oldest top post of the past year is newer\?/);
  });

  it('a post with no date makes the post-age stats missing, never a partial number', async () => {
    const dated = fighter('dated', { posts: [{ ageDays: 1 }, { ageDays: 2 }] });
    const undated = fighter('undated', { posts: [{ ageDays: 1 }, {}] });
    assert.strictEqual(await battleFor(dated, undated, 'newestPost:week:more'), null);
    assert.strictEqual(await battleFor(dated, fighter('nopost'), 'oldestPost:week:more'), null);
  });

  it('judges community age in days, and the older community wins on "more"', async () => {
    const old = fighter('oldsub', { ageDays: 5000 });
    const young = fighter('newsub', { ageDays: 120 });
    const battle = await battleFor(old, young, 'communityAge:week:more');
    assert.ok(battle);
    assert.deepStrictEqual([battle.statA, battle.statB, battle.winner], [5000, 120, 'A']);
    assert.strictEqual(battle.question, 'Which community is older?');
    assert.strictEqual(battle.unit, 'days since the community was created');
    const newer = await battleFor(old, young, 'communityAge:week:fewer');
    assert.strictEqual(newer?.winner, 'B');
    assert.strictEqual(newer?.question, 'Which community is newer?');
  });

  it('judges active users, and says the number was taken when the edition was built', async () => {
    const busy = fighter('busy', { active: 900 });
    const calm = fighter('calm', { active: 12 });
    const battle = await battleFor(busy, calm, 'activeUsers:week:more');
    assert.ok(battle);
    assert.deepStrictEqual([battle.statA, battle.statB, battle.winner], [900, 12, 'A']);
    assert.match(battle.question ?? '', /users online when this edition was built\?/);
  });

  it('a community without the number is missing: the pitch is dropped, not changed to another stat', async () => {
    const known = fighter('known', { ageDays: 100, active: 5 });
    const unknown = fighter('unknown', { ageDays: null, active: null });
    assert.strictEqual(await battleFor(known, unknown, 'communityAge:week:more'), null);
    assert.strictEqual(await battleFor(known, unknown, 'activeUsers:week:more'), null);
    // A Fighter that predates these fields has none of them.
    assert.strictEqual(await battleFor(known, fighter('legacy'), 'activeUsers:week:more'), null);
  });

  it('a tie is dropped', async () => {
    assert.strictEqual(
      await battleFor(fighter('one', { ageDays: 700 }), fighter('two', { ageDays: 700 }), 'communityAge:week:more'),
      null
    );
  });

  it('every new metric has a question and a unit', () => {
    for (const id of ['newestPost:all:more', 'oldestPost:hour:more', 'communityAge:week:more', 'activeUsers:week:fewer']) {
      assert.ok(parseMetricId(id), id);
      const info = infoFor(id);
      assert.ok(info?.question.endsWith('?'), id);
      assert.ok(info?.unit, id);
    }
  });
});
