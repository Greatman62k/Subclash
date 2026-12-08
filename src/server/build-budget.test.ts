import { describe, it } from 'node:test';
import assert from 'node:assert';
import { BATTLES_PER_DAY } from '../shared/game.js';
import type { Window } from '../shared/game.js';
import { MAIN_FIGHTER_BUDGET, MAX_FIGHTERS_PER_BUILD, TRENDING_RESERVE, buildBattles } from './core/reddit-data/build.js';
import type { Fighter } from './core/reddit-data.js';

// A different number for every name, so no two communities ever tie.
const hash = (name: string): number => {
  let h = 2166136261;
  for (const ch of name.toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
};

const fighter = (name: string, window: Window): Fighter => {
  const n = hash(name) % 1_000_000;
  return {
    name,
    id: undefined,
    subscribers: 10_000 + n,
    window,
    ageDays: 100 + (n % 5000),
    active: 10 + (n % 900),
    posts: Array.from({ length: 10 }, (_, i) => ({
      score: 100 + n + i,
      comments: 10 + (n % 300) + i,
      title: `Post ${i} of ${name}`,
      ageDays: 0.5 + i + (n % 7) / 10,
    })),
    top: { title: `Top of ${name}`, score: 100 + n, comments: 10, url: `https://www.reddit.com/r/${name}/` },
  };
};

const trendNames = Array.from({ length: 10 }, (_, i) => `trend${i}`);
const frontPage = async () => trendNames.map((subredditName) => ({ subredditName, nsfw: false }));

/** A reader that counts what it is asked, and resolves only the names `can` accepts. */
const reader = (can: (name: string) => boolean) => {
  const asked = new Set<string>();
  const loader = async (name: string, window: Window = 'week'): Promise<Fighter | null> => {
    asked.add(`${name.toLowerCase()}|${window}`);
    return can(name) ? fighter(name, window) : null;
  };
  return { loader, asked };
};

const quiet = async <T>(run: () => Promise<T>): Promise<T> => {
  const original = console.warn;
  const log = console.log;
  console.warn = () => undefined;
  console.log = () => undefined;
  try {
    return await run();
  } finally {
    console.warn = original;
    console.log = log;
  }
};

describe('the build keeps fighter reads for the front-page face-off', () => {
  it('reserves part of the budget, and the parts add up', () => {
    assert.ok(TRENDING_RESERVE >= 10);
    assert.strictEqual(MAIN_FIGHTER_BUDGET + TRENDING_RESERVE, MAX_FIGHTERS_PER_BUILD);
  });

  it('still finds a face-off after every rivalry has failed', async () => {
    // Nothing curated can be read, so the rivalries burn the whole main budget.
    const { loader, asked } = reader((name) => name.startsWith('trend'));
    const battles = await quiet(() => buildBattles(7, [], { loader, frontPage }));
    assert.strictEqual(battles.filter((battle) => battle.kind === 'trending').length, 1);
    const main = [...asked].filter((key) => !key.startsWith('trend'));
    assert.ok(main.length <= MAIN_FIGHTER_BUDGET, `${main.length} main reads`);
    assert.ok(asked.size <= MAX_FIGHTERS_PER_BUILD, `${asked.size} reads in all`);
  });

  it('reads at most the whole budget however many pitches and rivalries fail', async () => {
    const { loader, asked } = reader(() => false);
    const pitches = [1, 2, 3].map((n) => ({
      a: `pitcha${n}`,
      b: `pitchb${n}`,
      metric: 'size',
      author: `author${n}`,
      commentId: `t1_${n}`,
      sourcePostId: 't3_src',
    }));
    const battles = await quiet(() => buildBattles(3, pitches, { loader, frontPage }));
    assert.deepStrictEqual(battles, []);
    assert.ok(asked.size <= MAX_FIGHTERS_PER_BUILD, `${asked.size} reads`);
  });

  it('builds a full day when everything can be read', async () => {
    const { loader, asked } = reader(() => true);
    const battles = await quiet(() => buildBattles(12, [], { loader, frontPage }));
    assert.strictEqual(battles.length, BATTLES_PER_DAY);
    assert.ok(battles.some((battle) => battle.kind === 'trending'));
    assert.ok(asked.size <= MAX_FIGHTERS_PER_BUILD);
    const names = battles.flatMap((battle) => [battle.a.toLowerCase(), battle.b.toLowerCase()]);
    assert.strictEqual(new Set(names).size, names.length, 'a community fights once a day');
  });
});
