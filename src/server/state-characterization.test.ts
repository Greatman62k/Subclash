import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { reddit, redis } from '@devvit/web/server';
import { BATTLES_PER_DAY, editionFor, formatPitch } from '../shared/game';
import { createFakeRedis } from './fake-redis';
import {
  SUBREDDIT, TODAY, asViewer, callRoute, crowd, freezeTime, makeBattles, makeBattlesWithPitch, picksFor,
  quietly, seedEdition, setMarker, unfreezeTime,
} from './edition-fixtures';
import type { PlayerSeed } from './edition-fixtures';
import { matchesGolden } from './golden';
import { resetPreviousMemoForTests } from './core/hive/previous';
import { buildState } from './routes/game/build-state';
import {
  battlesKey, bestKey, dayKey, pitchCommentTargetKey, pitchCreditsKey, pitchedKey, postDeletedKey, postForDayKey,
  userCommentRefKey,
} from './core/hive/keys';

/**
 * Characterization of what /state (buildState) says today, so the refactors
 * that change how it is assembled (central loader, shared reads, a memo) can
 * be shown not to change what it says.
 *
 * Two layers. The assertions state the rules a reader would expect (and are
 * the part to read when a test fails). The golden files pin the whole
 * response, field for field, for the main situations.
 *
 * Fixed in the data: day 4 is live ("today"), day 3 is yesterday. alice plays
 * 'ABA', which is every battle right, so her day is perfect.
 */
const fake = createFakeRedis(1, { virtualClock: true });
const TODAY_POST = 't3_today';
const YDAY_POST = 't3_yday';

const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };
const withAlice = [...crowd(12), alice];

type Body = Record<string, unknown> & {
  battles: Array<Record<string, unknown>>;
  mine: { total: number; maxTotal: number; battles: Array<Record<string, unknown>> } | null;
  chart: { mine: number | null; counts: number[] | null; voters: number } | null;
  xp: { banked: number; counted: boolean } | null;
};

const stateOf = async (postId: string, username: string | undefined): Promise<Body> => {
  const reply = await quietly(() => callRoute(postId, username, 'GET', '/state'));
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body as Body;
};

/** Yesterday's finished edition, with its own communities, and alice's play in it. */
const seedYesterday = () =>
  seedEdition(fake, {
    postId: YDAY_POST, day: TODAY - 1, battles: makeBattles('y'),
    players: [...crowd(12), { username: 'alice', picks: picksFor('BAB'), streak: 2 }], finalized: true,
  });

describe('/state', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  describe('a live edition', () => {
    it('for someone who has not played: the day, the crowd so far, and nothing that gives an answer away', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      const state = await stateOf(TODAY_POST, 'bob');

      assert.equal(state['postId'], TODAY_POST);
      assert.equal(state['username'], 'bob');
      assert.equal(state['closed'], false);
      assert.equal(state['test'], false);
      assert.equal(state['dayNumber'], editionFor(TODAY));
      assert.equal(state['subreddit'], SUBREDDIT);
      assert.equal(state['players'], 13);
      assert.equal(state['mine'], null);
      assert.equal(state['chart'], null);
      assert.equal(state['xp'], null);
      assert.equal(state['outcome'], null, 'a live edition never shows how the day ended');
      assert.equal(state['beat'], null);
      assert.deepEqual(state['takes'], []);
      assert.equal(state['pitched'], false);
      assert.equal(state['posted'], false);
      assert.equal(state['yourPitch'], null);
      assert.deepEqual(state['streak'], { count: 0, atRisk: false });
      assert.deepEqual(state['pitchStats'], { pitched: 0, picked: 0 });

      assert.equal(state.battles.length, BATTLES_PER_DAY);
      for (const battle of state.battles) {
        for (const secret of ['statA', 'statB', 'winner', 'topA', 'topB', 'seed']) {
          assert.equal(secret in battle, false, `battle must not carry ${secret} before the player has played`);
        }
      }
      // Yesterday's closest fight is the teaser, and the all-time war is shown.
      assert.ok(state['last'] && typeof state['last'] === 'object');
      assert.equal((state['war'] as unknown[]).length, 5);
      matchesGolden('state-live-unplayed', state);
    });

    it('for someone who has played: the scored result, the chart to place on, and the XP bar', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      const state = await stateOf(TODAY_POST, 'alice');

      assert.ok(state.mine);
      assert.equal(state.mine.battles.length, BATTLES_PER_DAY);
      assert.ok(state.mine.battles.every((battle) => battle['correct'] === true), 'ABA calls every winner');
      assert.ok(state.mine.total > 0 && state.mine.total <= state.mine.maxTotal);
      // The stats are revealed in the result, after the lock.
      for (const battle of state.mine.battles) assert.equal(typeof battle['statA'], 'number');
      // The chart is there, but the crowd's squares are held back until she places hers.
      assert.ok(state.chart);
      assert.equal(state.chart.mine, null);
      assert.equal(state.chart.counts, null);
      assert.equal(state.chart.voters, 0);
      // Open and not finalized: yesterday's XP is banked, today's is not in it yet, so the bar adds it on top.
      const bankedByYesterday = Number(fake.ops.hGet(bestKey('alice'), 'xp'));
      assert.ok(bankedByYesterday > 0, 'yesterday\'s finalization banked something');
      assert.deepEqual(state.xp, { banked: bankedByYesterday, counted: false });
      assert.equal(state['outcome'], null);
      assert.equal(state['beat'], null);
      // Played yesterday and today: the streak is safe, three days in.
      assert.deepEqual(state['streak'], { count: 3, atRisk: false });
      matchesGolden('state-live-played', state);
    });

    it('once she has placed on the chart: her square and everyone\'s counts', async () => {
      await seedEdition(fake, {
        postId: TODAY_POST, day: TODAY, players: withAlice, chartVotes: { alice: 4, p00: 1, p01: 4 },
      });
      const state = await stateOf(TODAY_POST, 'alice');
      assert.ok(state.chart);
      assert.equal(state.chart.mine, 4);
      assert.equal(state.chart.voters, 3);
      assert.deepEqual(state.chart.counts, [0, 1, 0, 0, 2, 0, 0, 0, 0]);
      // Someone who voted but never played still sees nothing: the chart needs a play to show.
      const lurker = await stateOf(TODAY_POST, 'bob');
      assert.equal(lurker.chart, null);
      matchesGolden('state-live-played-charted', state);
    });

    it('a streak from yesterday is at risk until today is played', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: crowd(12) });
      // alice played yesterday only: her streak key says so.
      const state = await stateOf(TODAY_POST, 'alice');
      assert.deepEqual(state['streak'], { count: 2, atRisk: true });
    });

    it('a logged-out viewer is a stand-in name with no records', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      const state = await stateOf(TODAY_POST, undefined);
      assert.equal(state['username'], '(logged out)');
      assert.equal(state['mine'], null);
      assert.equal(state['xp'], null);
      assert.deepEqual(state['pitchStats'], { pitched: 0, picked: 0 });
      assert.deepEqual(state['streak'], { count: 0, atRisk: false });
    });

    it('a moderator test edition counts plays but has no XP, and reads its own streak', async () => {
      await seedEdition(fake, { postId: 't3_test', day: TODAY, players: withAlice, test: true });
      const state = await stateOf('t3_test', 'alice');
      assert.equal(state['test'], true);
      assert.ok(state.mine, 'a test edition still scores the play');
      assert.equal(state.xp, null);
      assert.deepEqual(state['streak'], { count: 3, atRisk: false });
      assert.equal(state['last'], null, 'a test edition has no yesterday');
    });

    it('shows a pitch author which battle is theirs, and nobody else', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice, battles: makeBattlesWithPitch('dana') });
      assert.equal((await stateOf(TODAY_POST, 'dana'))['yourPitch'], BATTLES_PER_DAY - 1);
      assert.equal((await stateOf(TODAY_POST, 'DANA'))['yourPitch'], BATTLES_PER_DAY - 1, 'names match without case');
      assert.equal((await stateOf(TODAY_POST, 'bob'))['yourPitch'], null);
      const seen = await stateOf(TODAY_POST, 'bob');
      assert.equal(seen.battles[BATTLES_PER_DAY - 1]?.['author'], 'dana');
    });

    it('reports a shared result comment once it is recorded as done', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      setMarker(fake, 'comment', TODAY_POST, 'alice', 'done:v3:t1_shared');
      assert.equal((await stateOf(TODAY_POST, 'alice'))['posted'], true);
      // A claim that is still pending is not "posted".
      setMarker(fake, 'comment', TODAY_POST, 'alice', `pending:${Date.now()}:abc`);
      assert.equal((await stateOf(TODAY_POST, 'alice'))['posted'], false);
    });
  });

  describe('a closed edition', () => {
    it('closed by the date but not yet finalized: scored, no standing, XP not yet banked', async () => {
      await seedEdition(fake, { postId: YDAY_POST, day: TODAY - 1, players: withAlice });
      const state = await stateOf(YDAY_POST, 'alice');
      assert.equal(state['closed'], true);
      assert.ok(state.mine);
      assert.equal(state['beat'], null, 'no standing until finalization has counted everyone');
      assert.deepEqual(state.xp, { banked: 0, counted: false });
      assert.equal(state['outcome'], null, 'she played, so she sees her own result, not the outcome');
      matchesGolden('state-closed-unfinalized-played', state);
    });

    it('finalized: her standing among everyone, and her XP banked exactly once', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice, finalized: true });
      const state = await stateOf(TODAY_POST, 'alice');
      assert.equal(state['closed'], true, 'finalizing closes the edition even on its own day');
      assert.ok(state.mine);
      const beat = state['beat'] as { percent: number; players: number; top: boolean } | null;
      assert.ok(beat, 'a finalized day with enough players has a standing');
      assert.equal(beat.players, 13);
      assert.ok(state.xp?.counted === true && state.xp.banked > 0);
      matchesGolden('state-closed-finalized-played', state);
    });

    it('finalized, for someone who never played: how the day ended, with no names and no picks', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice, finalized: true });
      const state = await stateOf(TODAY_POST, 'bob');
      assert.equal(state['closed'], true);
      assert.equal(state.mine, null);
      assert.equal(state['beat'], null);
      assert.equal(state.xp, null);
      const outcome = state['outcome'] as Array<{ winner: string; leanA: number; players: number }>;
      assert.equal(outcome.length, BATTLES_PER_DAY);
      assert.deepEqual(outcome.map((o) => o.winner), ['A', 'B', 'A']);
      assert.ok(outcome.every((o) => o.players === 13));
      assert.equal(JSON.stringify(outcome).includes('alice'), false);
      matchesGolden('state-closed-finalized-unplayed', state);
    });

    it('a finalized day with too few players has no standing', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: [alice, ...crowd(3)], finalized: true });
      const state = await stateOf(TODAY_POST, 'alice');
      assert.equal(state['beat'], null);
    });
  });

  describe('yesterday\'s edition, once it is deleted', () => {
    // The teaser and the standing are built from another edition's data. A deletion
    // must take effect on the very next request, whatever was read a moment before,
    // and a deletion that lands while the data is being read must still win. These
    // are the rules any sharing or memo of those reads has to keep.
    it('is no longer the teaser, on the very next request', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      assert.ok((await stateOf(TODAY_POST, 'bob'))['last'], 'the teaser is there while it exists');
      fake.ops.set(postDeletedKey(YDAY_POST), '1');
      assert.equal((await stateOf(TODAY_POST, 'bob'))['last'], null);
      const summary = await quietly(() => callRoute(TODAY_POST, 'bob', 'GET', '/summary'));
      assert.equal((summary.body as { last: unknown }).last, null);
    });

    it('is not the standing either, on the very next request', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: crowd(12) });
      const before = await quietly(() => callRoute(TODAY_POST, 'alice', 'GET', '/summary'));
      assert.ok((before.body as { yesterday: unknown }).yesterday, 'alice has a standing while it exists');
      fake.ops.set(postDeletedKey(YDAY_POST), '1');
      const after = await quietly(() => callRoute(TODAY_POST, 'alice', 'GET', '/summary'));
      assert.equal((after.body as { yesterday: unknown }).yesterday, null);
    });

    it('is not the teaser when the deletion lands while its battles are being read', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      // The trigger runs between the first look at the flag and the end of the read.
      const realGet = redis.get;
      redis.get = async (key: string) => {
        const value = await realGet.call(redis, key);
        if (key === battlesKey(YDAY_POST)) fake.ops.set(postDeletedKey(YDAY_POST), '1');
        return value;
      };
      try {
        assert.equal((await stateOf(TODAY_POST, 'bob'))['last'], null);
      } finally {
        redis.get = realGet;
      }
    });
  });

  describe('an edition that is not available', () => {
    it('a deleted edition is gone: 503, and nothing of it is sent', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice, deleted: true });
      const reply = await quietly(() => callRoute(TODAY_POST, 'alice', 'GET', '/state'));
      assert.equal(reply.status, 503);
      assert.deepEqual(reply.body, {
        status: 'error',
        message: 'This archived edition has no saved battle snapshot, so its original results cannot be reconstructed safely.',
      });
    });

    it('an old edition with no saved snapshot is never rebuilt from today\'s data', async () => {
      fake.ops.set(dayKey('t3_ancient'), String(TODAY - 2));
      const reply = await quietly(() => callRoute('t3_ancient', 'alice', 'GET', '/state'));
      assert.equal(reply.status, 503);
      assert.match(String((reply.body as { message: string }).message), /archived edition/);
      assert.equal(fake.has(battlesKey('t3_ancient')), false, 'nothing was seeded');
    });

    it('a post with no edition day is a plain server error, not a half-built state', async () => {
      // A complete snapshot but no day recorded: buildState refuses rather than guess.
      fake.ops.set(battlesKey('t3_nodate'), JSON.stringify(makeBattles('x')));
      const reply = await quietly(() => callRoute('t3_nodate', 'alice', 'GET', '/state'));
      assert.equal(reply.status, 500);
      assert.deepEqual(reply.body, { status: 'error', message: "Could not load today's clash" });
    });

    it('a request with no post is a 400', async () => {
      const reply = await quietly(() => callRoute(undefined, 'alice', 'GET', '/state'));
      assert.equal(reply.status, 400);
    });
  });

  describe('the pitch a player sent', () => {
    it('is unknown until the next edition exists, then decided, and tells which edition ran it', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      setMarker(fake, 'pitch', TODAY_POST, 'alice', 'done:v3:t1_mine');
      const waiting = (await stateOf(TODAY_POST, 'alice'))['pitch'];
      assert.deepEqual(waiting, { commentId: 't1_mine', ranIn: null, ranPostId: null, decided: false, bonusXp: 0 });
      assert.equal((await stateOf(TODAY_POST, 'alice'))['pitched'], true);

      // The next edition exists and did not run it: decided, not picked.
      fake.ops.hSet(postForDayKey(TODAY + 1), { id: 't3_next' });
      assert.deepEqual((await stateOf(TODAY_POST, 'alice'))['pitch'], { commentId: 't1_mine', ranIn: null, ranPostId: null, decided: true, bonusXp: 0 });

      // It ran as a battle of t3_next, and the pick banked bonus XP there.
      fake.ops.set(pitchCommentTargetKey('t1_mine'), 't3_next');
      fake.ops.set(dayKey('t3_next'), String(TODAY + 1));
      fake.ops.hSet(pitchCreditsKey('t3_next'), { picked: '1', 'picked-xp': '40' });
      assert.deepEqual((await stateOf(TODAY_POST, 'alice'))['pitch'], {
        commentId: 't1_mine', ranIn: editionFor(TODAY + 1), ranPostId: 't3_next', decided: true, bonusXp: 40,
      });
    });

    it('a completed marker from before comment ids has no status to show', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      setMarker(fake, 'pitch', TODAY_POST, 'alice', 'done:v2');
      const state = await stateOf(TODAY_POST, 'alice');
      assert.equal(state['pitched'], true);
      assert.equal(state['pitch'], null);
    });
  });

  describe('the legacy pitch marker (a bare "1", written before a pitch was really posted)', () => {
    const realGetComments = Reflect.get(reddit, 'getComments');
    const asks: unknown[] = [];
    let comments: Array<{ id: string; authorName: string; body: string }> = [];
    before(() => {
      Reflect.set(reddit, 'getComments', (options: unknown) => {
        asks.push(options);
        return { all: async () => comments };
      });
    });
    after(() => { Reflect.set(reddit, 'getComments', realGetComments); });
    beforeEach(() => { asks.length = 0; comments = []; });

    const pitchBody = formatPitch({ a: 'cats', b: 'dogs', metric: 'size' });
    const seedLegacy = async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      setMarker(fake, 'pitch', TODAY_POST, 'alice', '1');
    };

    it('is upgraded to a completed pitch when the player\'s pitch comment is found', async () => {
      await seedLegacy();
      comments = [
        { id: 't1_other', authorName: 'someone', body: pitchBody },
        { id: 't1_found', authorName: 'ALICE', body: pitchBody },
      ];
      const state = await stateOf(TODAY_POST, 'alice');
      assert.equal(state['pitched'], true);
      assert.equal((state['pitch'] as { commentId: string }).commentId, 't1_found');
      assert.equal(fake.ops.hGet(pitchedKey(TODAY_POST), 'alice'), 'done:v3:t1_found');
      assert.ok(fake.has(userCommentRefKey('t1_found')), 'the comment is recorded so a deletion can release it');
      // One Reddit listing of the newest 1000 comments, nothing more.
      assert.equal(asks.length, 1);
      assert.deepEqual(asks[0], { postId: TODAY_POST, sort: 'new', limit: 1000, pageSize: 100 });
    });

    it('is cleared when no pitch comment by the player exists, so they can pitch again', async () => {
      await seedLegacy();
      comments = [
        { id: 't1_x', authorName: 'someone', body: pitchBody },
        { id: 't1_y', authorName: 'alice', body: 'just a normal comment' },
      ];
      const state = await stateOf(TODAY_POST, 'alice');
      assert.equal(state['pitched'], false);
      assert.equal(state['pitch'], null);
      assert.equal(fake.ops.hGet(pitchedKey(TODAY_POST), 'alice'), undefined);
    });

    it('is never looked up for a player with no marker, or a completed one', async () => {
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      await stateOf(TODAY_POST, 'alice');
      setMarker(fake, 'pitch', TODAY_POST, 'alice', 'done:v3:t1_done');
      await stateOf(TODAY_POST, 'alice');
      assert.equal(asks.length, 0);
    });
  });

  describe('buildState itself', () => {
    it('is what the route returns, for the same viewer', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice, chartVotes: { alice: 2 } });
      const direct = await quietly(() => asViewer(TODAY_POST, 'alice', () => buildState(TODAY_POST, 'alice')));
      const viaRoute = await stateOf(TODAY_POST, 'alice');
      assert.deepEqual(JSON.parse(JSON.stringify(direct)), viaRoute);
    });

    it('does not change anything it reads: two calls in a row give the same answer and write nothing', async () => {
      await seedYesterday();
      await seedEdition(fake, { postId: TODAY_POST, day: TODAY, players: withAlice });
      const first = await stateOf(TODAY_POST, 'alice');
      const writes = () => fake.callLog.filter((call) => ['set', 'hSet', 'hDel', 'del', 'hIncrBy', 'exec'].includes(call.name)).length;
      // The first call warms the all-time war cache (a write by design); after that, reads only.
      const before = writes();
      const second = await stateOf(TODAY_POST, 'alice');
      assert.deepEqual(second, first);
      assert.equal(writes(), before, 'a steady-state state request performs no writes');
    });
  });
});
