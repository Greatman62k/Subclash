import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BATTLES_PER_DAY, editionFor } from '../shared/game';
import { createFakeRedis } from './fake-redis';
import {
  SUBREDDIT, TODAY, callRoute, crowd, freezeTime, makeBattles, makeBattlesWithPitch, picksFor, quietly, seedEdition,
  unfreezeTime,
} from './edition-fixtures';
import type { PlayerSeed } from './edition-fixtures';
import { matchesGolden } from './golden';
import { resetPreviousMemoForTests } from './core/hive/previous';
import { battlesKey, dayKey } from './core/hive/keys';

/**
 * Characterization of GET /summary, the lean read the splash screen makes. It
 * answers from the same edition data as /state but is its own code path, with
 * its own shape and a few differences that are easy to lose in a refactor
 * (an XP object for someone who has not played, a standing for yesterday, a
 * shorter wording for an archived edition). Pinned here as they are today.
 *
 * Day 4 is live ("today"), day 3 is yesterday. alice plays 'ABA' (every battle
 * right). p01 played yesterday but has not played today.
 */
const fake = createFakeRedis(1, { virtualClock: true });
const TODAY_POST = 't3_today';
const YDAY_POST = 't3_yday';

const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };
const todaysPlayers = [...crowd(12).filter((player) => player.username !== 'p01'), alice];

type Summary = Record<string, unknown> & {
  battles: Array<Record<string, unknown>>;
  mine: { total: number; maxTotal: number; battles: Array<Record<string, unknown>> } | null;
  xp: { banked: number; counted: boolean } | null;
  yesterday: { edition: number; total: number; maxTotal: number; beat: { percent: number; players: number; top: boolean } } | null;
};

const summaryOf = async (postId: string, username: string | undefined): Promise<Summary> => {
  const reply = await quietly(() => callRoute(postId, username, 'GET', '/summary'));
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body as Summary;
};
const stateOf = async (postId: string, username: string | undefined): Promise<Record<string, unknown>> => {
  const reply = await quietly(() => callRoute(postId, username, 'GET', '/state'));
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body as Record<string, unknown>;
};

/** Yesterday's finished edition: everyone in `crowd(12)` plus alice, so p01 has a standing there. */
const seedYesterday = () =>
  seedEdition(fake, {
    postId: YDAY_POST, day: TODAY - 1, battles: makeBattles('y'),
    players: [...crowd(12), { username: 'alice', picks: picksFor('BAB'), streak: 2 }], finalized: true,
  });
const seedToday = (extra: Partial<Parameters<typeof seedEdition>[1]> = {}) =>
  seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: todaysPlayers, ...extra });

describe('/summary', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  describe('a live edition', () => {
    it('for a newcomer: the day and the crowd, an empty XP bar, no standing, and no answers', async () => {
      await seedYesterday();
      await seedToday();
      const summary = await summaryOf(TODAY_POST, 'bob');
      assert.equal(summary['postId'], TODAY_POST);
      assert.equal(summary['closed'], false);
      assert.equal(summary['dayNumber'], editionFor(TODAY));
      assert.equal(summary['subreddit'], SUBREDDIT);
      assert.equal(summary['players'], 12);
      assert.equal(summary['mine'], null);
      assert.equal(summary['yesterday'], null, 'bob did not play yesterday');
      assert.equal(summary['yourPitch'], null);
      assert.deepEqual(summary['streak'], { count: 0, atRisk: false });
      // Unlike /state, a signed-in viewer who has not played still gets an XP object.
      assert.deepEqual(summary.xp, { banked: 0, counted: false });
      assert.ok(summary['last'] && typeof summary['last'] === 'object', 'yesterday\'s closest fight is the teaser');
      assert.equal(summary.battles.length, BATTLES_PER_DAY);
      for (const battle of summary.battles) {
        for (const secret of ['statA', 'statB', 'winner', 'topA', 'topB', 'seed']) {
          assert.equal(secret in battle, false, `battle must not carry ${secret} before the player has played`);
        }
      }
      matchesGolden('summary-live-newcomer', summary);
    });

    it('for someone who played yesterday and not today: where yesterday\'s day stood, to come back for', async () => {
      await seedYesterday();
      await seedToday();
      const summary = await summaryOf(TODAY_POST, 'p01');
      assert.equal(summary['mine'], null);
      assert.ok(summary.yesterday, 'p01 has a finished day to be told about');
      assert.equal(summary.yesterday.edition, editionFor(TODAY - 1));
      assert.equal(summary.yesterday.beat.players, 13);
      assert.deepEqual(summary['streak'], { count: 2, atRisk: true });
      matchesGolden('summary-live-played-yesterday', summary);
    });

    it('for someone who has played: the scored result and the XP bar, and no yesterday', async () => {
      await seedYesterday();
      await seedToday();
      const summary = await summaryOf(TODAY_POST, 'alice');
      assert.ok(summary.mine);
      assert.equal(summary.mine.battles.length, BATTLES_PER_DAY);
      assert.ok(summary.mine.battles.every((battle) => battle['correct'] === true));
      assert.ok(summary.mine.total > 0 && summary.mine.total <= summary.mine.maxTotal);
      assert.equal(summary.yesterday, null, 'a player of today is not shown yesterday');
      assert.ok(summary.xp && summary.xp.banked > 0 && summary.xp.counted === false);
      assert.deepEqual(summary['streak'], { count: 3, atRisk: false });
      matchesGolden('summary-live-played', summary);
    });

    it('a logged-out viewer is a stand-in name: no XP, no standing, no streak', async () => {
      await seedYesterday();
      await seedToday();
      const summary = await summaryOf(TODAY_POST, undefined);
      assert.equal(summary.xp, null);
      assert.equal(summary.yesterday, null);
      assert.equal(summary['mine'], null);
      assert.deepEqual(summary['streak'], { count: 0, atRisk: false });
    });

    it('a moderator test edition: scored, no XP, no yesterday, and no teaser', async () => {
      await seedEdition(fake, { postId: 't3_test', day: TODAY, players: todaysPlayers, test: true });
      const summary = await summaryOf('t3_test', 'alice');
      assert.ok(summary.mine);
      assert.equal(summary.xp, null);
      assert.equal(summary.yesterday, null);
      assert.equal(summary['last'], null);
      assert.deepEqual(summary['streak'], { count: 3, atRisk: false });
    });

    it('tells a pitch author which battle is theirs', async () => {
      await seedToday({ battles: makeBattlesWithPitch('dana') });
      assert.equal((await summaryOf(TODAY_POST, 'dana'))['yourPitch'], BATTLES_PER_DAY - 1);
      assert.equal((await summaryOf(TODAY_POST, 'DANA'))['yourPitch'], BATTLES_PER_DAY - 1);
      assert.equal((await summaryOf(TODAY_POST, 'bob'))['yourPitch'], null);
    });
  });

  describe('a closed edition', () => {
    it('finalized, viewed by a player: the scored result and XP counted, and no yesterday', async () => {
      await seedToday({ finalized: true });
      const summary = await summaryOf(TODAY_POST, 'alice');
      assert.equal(summary['closed'], true);
      assert.ok(summary.mine);
      assert.ok(summary.xp?.counted === true && summary.xp.banked > 0);
      assert.equal(summary.yesterday, null);
      matchesGolden('summary-closed-finalized-played', summary);
    });

    it('closed by the date, viewed by someone who did not play: no result, no yesterday', async () => {
      await seedYesterday();
      const summary = await summaryOf(YDAY_POST, 'bob');
      assert.equal(summary['closed'], true);
      assert.equal(summary['mine'], null);
      assert.equal(summary.yesterday, null, 'the standing is only offered on a live edition');
    });
  });

  describe('an edition that is not available', () => {
    it('a deleted edition is gone: 503, in the summary\'s own words', async () => {
      await seedToday({ deleted: true });
      const reply = await quietly(() => callRoute(TODAY_POST, 'alice', 'GET', '/summary'));
      assert.equal(reply.status, 503);
      assert.deepEqual(reply.body, { status: 'error', message: 'This archived edition has no saved battle snapshot.' });
    });

    it('an old edition with no saved snapshot is never rebuilt from today\'s data', async () => {
      fake.ops.set(dayKey('t3_ancient'), String(TODAY - 2));
      const reply = await quietly(() => callRoute('t3_ancient', 'alice', 'GET', '/summary'));
      assert.equal(reply.status, 503);
      assert.equal(fake.has(battlesKey('t3_ancient')), false);
    });

    it('a post with no edition day is a plain server error', async () => {
      fake.ops.set(battlesKey('t3_nodate'), JSON.stringify(makeBattles('x')));
      const reply = await quietly(() => callRoute('t3_nodate', 'alice', 'GET', '/summary'));
      assert.equal(reply.status, 500);
      assert.deepEqual(reply.body, { status: 'error', message: "Could not load today's clash" });
    });

    it('a request with no post is a 400', async () => {
      const reply = await quietly(() => callRoute(undefined, 'alice', 'GET', '/summary'));
      assert.equal(reply.status, 400);
    });
  });

  describe('against /state', () => {
    it('agrees on everything the two share, for a player and for a newcomer, live and closed', async () => {
      await seedYesterday();
      await seedToday();
      const shared = ['postId', 'closed', 'dayNumber', 'battles', 'players', 'mine', 'subreddit', 'last', 'streak', 'yourPitch'];
      for (const [post, user] of [[TODAY_POST, 'alice'], [TODAY_POST, 'bob'], [TODAY_POST, 'p01'], [YDAY_POST, 'alice'], [YDAY_POST, 'bob']] as const) {
        const summary = await summaryOf(post, user);
        const state = await stateOf(post, user);
        for (const field of shared) assert.deepEqual(summary[field], state[field], `${field} for ${user} on ${post}`);
      }
    });

    it('does not change anything it reads: two calls in a row give the same answer and write nothing', async () => {
      await seedYesterday();
      await seedToday();
      const first = await summaryOf(TODAY_POST, 'p01');
      const writes = () => fake.callLog.filter((call) => ['set', 'hSet', 'hDel', 'del', 'hIncrBy', 'exec'].includes(call.name)).length;
      const before = writes();
      const second = await summaryOf(TODAY_POST, 'p01');
      assert.deepEqual(second, first);
      assert.equal(writes(), before);
    });
  });
});
