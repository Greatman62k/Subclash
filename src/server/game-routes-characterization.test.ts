import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { reddit } from '@devvit/web/server';
import { APP_NAME, BATTLES_PER_DAY } from '../shared/game';
import { createFakeRedis } from './fake-redis';
import {
  TODAY, callRoute, crowd, freezeTime, makeBattles, picksFor, quietly, seedEdition, setMarker, unfreezeTime,
} from './edition-fixtures';
import type { PlayerSeed } from './edition-fixtures';
import { matchesGolden } from './golden';
import { resetPreviousMemoForTests } from './core/hive/previous';
import { statsDateForDay } from './core/stats';
import {
  aggKey, chartCountsKey, chartVotersKey, commentedKey, dayKey, postDeletedKey, promptCommentKey, resultsKey, streakKey,
  testStreakKey,
} from './core/hive/keys';

/**
 * Characterization of the write routes that answer with the player's new
 * state: /play, /chart and /comment. Each ends in buildState, so these pin what
 * the player is told after acting, and which checks come before the action.
 * (/pitch is not covered here: it reads Reddit to validate a pitch, and needs a
 * Reddit stub of its own.)
 *
 * The order of the checks is part of what is pinned: a refactor that loads the
 * edition once for all of them must still answer a closed edition with a 409
 * before it looks at the body, and must still refuse a vote from someone who
 * has not played before it writes anything.
 */
const fake = createFakeRedis(1, { virtualClock: true });
const POST = 't3_today';
const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };

type State = Record<string, unknown> & {
  mine: { total: number; battles: Array<{ pick: string; guessA: number }> } | null;
  chart: { mine: number | null; counts: number[] | null; voters: number } | null;
};
type Reply = { status: number; body: unknown };

/** `postId` null is a request with no post in its context (undefined would just mean the default post). */
const NO_POST = null;
const post = (path: string, user: string | undefined, body?: unknown, postId: string | null = POST): Promise<Reply> =>
  quietly(() => callRoute(postId ?? undefined, user, 'POST', path, body));
const error = (message: string) => ({ status: 'error', message });
const seed = (players: PlayerSeed[], extra: Partial<Parameters<typeof seedEdition>[1]> = {}) =>
  seedEdition(fake, { postId: POST, day: TODAY, players, ...extra });
const statsOf = (field: string): string | undefined => fake.ops.hGet(`stats:${statsDateForDay(TODAY)}`, field);

describe('POST /play', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  it('stores the play and answers with the player\'s new state, the same one /state gives next', async () => {
    await seed(crowd(12));
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') });
    assert.equal(reply.status, 200);
    const state = reply.body as State;
    assert.ok(state.mine);
    assert.equal(state.mine.battles.length, BATTLES_PER_DAY);
    assert.deepEqual(state.mine.battles.map((b) => b.pick), ['A', 'B', 'A']);
    assert.equal(state['players'], 13, 'the crowd includes the new play');
    assert.deepEqual(state['streak'], { count: 1, atRisk: false });

    // Stored once, counted once, streak written.
    assert.ok(fake.ops.hGet(resultsKey(POST), 'bob'));
    assert.equal(fake.ops.hGet(aggKey(POST), 'n'), '13');
    assert.equal(fake.ops.hGet(streakKey('bob'), 'last'), String(TODAY));
    assert.equal(statsOf('plays'), '1', 'the day\'s play counter moved once');
    // And what a later /state says is exactly what /play said.
    const later = await quietly(() => callRoute(POST, 'bob', 'GET', '/state'));
    assert.deepEqual(later.body, reply.body);
    matchesGolden('play-first-play', reply.body);
  });

  it('a second play is not counted again, and the first picks stand', async () => {
    await seed(crowd(12));
    await post('/play', 'bob', { picks: picksFor('ABA') });
    const again = await post('/play', 'bob', { picks: picksFor('BAB', 90) });
    assert.equal(again.status, 200);
    const state = again.body as State;
    assert.deepEqual(state.mine?.battles.map((b) => b.pick), ['A', 'B', 'A']);
    assert.equal(fake.ops.hGet(aggKey(POST), 'n'), '13');
    assert.equal(statsOf('plays'), '1', 'a repeat is not a new play');
  });

  it('rounds and clamps guesses, and refuses malformed picks', async () => {
    await seed(crowd(12));
    const odd = await post('/play', 'bob', { picks: [{ side: 'A', guessA: 150 }, { side: 'B', guessA: -5 }, { side: 'A', guessA: 49.6 }] });
    assert.equal(odd.status, 200);
    assert.deepEqual((odd.body as State).mine?.battles.map((b) => b.guessA), [100, 0, 50]);

    const good = { side: 'A', guessA: 50 };
    const bad: unknown[] = [
      null, {}, { picks: [] }, { picks: [good, good] }, { picks: [good, good, good, good] },
      { picks: [good, good, { side: 'C', guessA: 50 }] },
      { picks: [good, good, { side: 'A', guessA: '50' }] },
      { picks: [good, good, null] },
    ];
    for (const body of bad) {
      const reply = await post('/play', 'carol', body);
      assert.equal(reply.status, 400, JSON.stringify(body));
      assert.deepEqual(reply.body, error('Invalid picks'));
    }
    assert.equal(fake.ops.hGet(resultsKey(POST), 'carol'), undefined, 'nothing was stored for a refused play');
    assert.equal(fake.ops.hGet(aggKey(POST), 'n'), '13', 'and only bob was counted');
  });

  it('is refused for a logged-out viewer, before anything is read from the body', async () => {
    await seed(crowd(12));
    const reply = await post('/play', undefined, { picks: picksFor('ABA') });
    assert.equal(reply.status, 401);
    assert.deepEqual(reply.body, error('Log in to Reddit to play'));
    assert.equal(fake.ops.hGet(aggKey(POST), 'n'), '12');
  });

  it('is a 400 when the request has no post', async () => {
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') }, NO_POST);
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body, error('postId is missing from context'));
  });

  it('is a 503 for a post whose edition day is not recorded yet', async () => {
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') });
    assert.equal(reply.status, 503);
    assert.deepEqual(reply.body, error('This edition is not ready yet'));
  });

  it('is a 409 once the date has moved on, and stores nothing', async () => {
    await seedEdition(fake, { postId: POST, day: TODAY - 1, players: crowd(12) });
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') });
    assert.equal(reply.status, 409);
    assert.deepEqual(reply.body, error('This edition has closed. You can still view its results.'));
    assert.equal(fake.ops.hGet(resultsKey(POST), 'bob'), undefined);
    assert.equal(statsOf('plays'), undefined);
  });

  it('is a 409 once the edition is closed early, on its own day', async () => {
    await seed(crowd(12), { closedOnly: true });
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') });
    assert.equal(reply.status, 409);
    assert.equal(fake.ops.hGet(resultsKey(POST), 'bob'), undefined);
  });

  it('is a 409 for a deleted edition, and stores nothing', async () => {
    await seed(crowd(12), { deleted: true });
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') });
    assert.equal(reply.status, 409);
    assert.equal(fake.ops.hGet(resultsKey(POST), 'bob'), undefined);
    assert.equal(fake.ops.hGet(aggKey(POST), 'n'), '12');
  });

  it('on a moderator test edition: counted in the crowd, on its own streak, and not in the day\'s stats', async () => {
    await seed(crowd(12), { test: true });
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') });
    assert.equal(reply.status, 200);
    const state = reply.body as State;
    assert.equal(state['test'], true);
    assert.equal(state['xp'], null);
    assert.equal(fake.ops.hGet(aggKey(POST), 'n'), '13');
    assert.equal(fake.ops.hGet(testStreakKey(POST, 'bob'), 'last'), String(TODAY));
    assert.equal(fake.has(streakKey('bob')), false, 'a test play never touches the lifetime streak');
    assert.equal(statsOf('plays'), undefined, 'and is not a real play');
  });

  it('continues a streak from yesterday', async () => {
    await seedEdition(fake, { postId: 't3_yday', day: TODAY - 1, players: [{ username: 'bob', picks: picksFor('ABA'), streak: 4 }], finalized: true });
    await seed(crowd(12));
    const reply = await post('/play', 'bob', { picks: picksFor('ABA') });
    assert.deepEqual((reply.body as State)['streak'], { count: 5, atRisk: false });
  });
});

describe('POST /chart', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => { fake.reset(); resetPreviousMemoForTests(); });

  it('places the player\'s square and answers with the chart, now showing everyone\'s counts', async () => {
    await seed([...crowd(12), alice], { chartVotes: { p00: 1, p01: 4 } });
    const reply = await post('/chart', 'alice', { cell: 4 });
    assert.equal(reply.status, 200);
    const state = reply.body as State;
    assert.ok(state.chart);
    assert.equal(state.chart.mine, 4);
    assert.equal(state.chart.voters, 3);
    assert.deepEqual(state.chart.counts, [0, 1, 0, 0, 2, 0, 0, 0, 0]);
    assert.equal(fake.ops.hGet(chartVotersKey(POST), 'alice'), '4');
    assert.equal(fake.ops.hGet(chartCountsKey(POST), 'c4'), '2');
    const later = await quietly(() => callRoute(POST, 'alice', 'GET', '/state'));
    assert.deepEqual(later.body, reply.body, 'what /state says next is what /chart said');
    matchesGolden('chart-placed', reply.body);
  });

  it('a second try changes nothing: the first square stands and counts once', async () => {
    await seed([...crowd(12), alice]);
    await post('/chart', 'alice', { cell: 4 });
    const again = await post('/chart', 'alice', { cell: 7 });
    assert.equal(again.status, 200);
    assert.equal((again.body as State).chart?.mine, 4);
    assert.equal(fake.ops.hGet(chartCountsKey(POST), 'c7'), undefined);
    assert.equal(fake.ops.hGet(chartCountsKey(POST), 'c4'), '1');
  });

  it('refuses someone who has not played, and writes no vote for them', async () => {
    await seed(crowd(12));
    const reply = await post('/chart', 'bob', { cell: 4 });
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body, error('Play the game first'));
    assert.equal(fake.ops.hGet(chartVotersKey(POST), 'bob'), undefined);
    assert.equal(fake.has(chartCountsKey(POST)), false);
  });

  it('says there is no chart on a day without a curated community, and writes no vote', async () => {
    await seed([...crowd(12), alice], { battles: makeBattles().map((battle) => ({ ...battle, kind: 'trending' as const })) });
    const reply = await post('/chart', 'alice', { cell: 4 });
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body, error('No chart today'));
    assert.equal(fake.ops.hGet(chartVotersKey(POST), 'alice'), undefined);
  });

  it('refuses a square that is not one of the nine', async () => {
    await seed([...crowd(12), alice]);
    for (const cell of [9, -1, 1.5, '4', null, undefined]) {
      const reply = await post('/chart', 'alice', { cell });
      assert.equal(reply.status, 400, String(cell));
      assert.deepEqual(reply.body, error('Pick one of the nine squares'));
    }
    assert.equal((await post('/chart', 'alice', 'not an object')).status, 400);
    assert.equal(fake.ops.hGet(chartVotersKey(POST), 'alice'), undefined);
  });

  it('is refused for a logged-out viewer', async () => {
    await seed([...crowd(12), alice]);
    const reply = await post('/chart', undefined, { cell: 4 });
    assert.equal(reply.status, 401);
    assert.deepEqual(reply.body, error('Log in to Reddit to place it'));
  });

  it('is a 400 when the request has no post', async () => {
    assert.equal((await post('/chart', 'alice', { cell: 4 }, NO_POST)).status, 400);
  });

  it('is a 409 once the edition has closed, even before the square is looked at', async () => {
    await seed([...crowd(12), alice], { closedOnly: true });
    for (const body of [{ cell: 4 }, { cell: 99 }]) {
      const reply = await post('/chart', 'alice', body);
      assert.equal(reply.status, 409);
      assert.deepEqual(reply.body, error('This edition has closed to chart votes.'));
    }
    assert.equal(fake.ops.hGet(chartVotersKey(POST), 'alice'), undefined);
  });

  it('is a 409 when the post has no edition day recorded', async () => {
    const reply = await post('/chart', 'alice', { cell: 4 });
    assert.equal(reply.status, 409);
  });
});

describe('POST /comment', () => {
  const realSubmit = Reflect.get(reddit, 'submitComment');
  const submitted: Array<{ id: string; text: string; runAs: string }> = [];
  const deleted: string[] = [];
  // Who Reddit says wrote the comment. The app posts as the player once it is approved for user actions.
  let authorOf: (asked: string) => string = (asked) => asked;
  let asking = '';

  before(() => {
    freezeTime();
    fake.install();
    Reflect.set(reddit, 'submitComment', async (options: { id: string; text: string; runAs: string }) => {
      submitted.push(options);
      const id = `t1_posted${submitted.length}`;
      return { id, authorName: authorOf(asking), delete: async () => { deleted.push(id); } };
    });
  });
  after(() => {
    Reflect.set(reddit, 'submitComment', realSubmit);
    fake.restore();
    unfreezeTime();
  });
  beforeEach(() => {
    fake.reset();
    resetPreviousMemoForTests();
    submitted.length = 0;
    deleted.length = 0;
    authorOf = (asked) => asked;
  });

  /** Posts as `user`, remembering who is asking so the stub can answer as Reddit would. */
  const comment = (user: string | undefined, body?: unknown, postId: string | null = POST) => {
    asking = user ?? '';
    return post('/comment', user, body, postId);
  };
  const seedWithThread = (extra: Partial<Parameters<typeof seedEdition>[1]> = {}) =>
    seed([...crowd(12), alice], { promptCommentId: 't1_thread', ...extra });

  it('posts the result as a reply to the pinned thread, records it, and answers with the state', async () => {
    await seedWithThread();
    const reply = await comment('alice', { take: 'cats were never in doubt' });
    assert.equal(reply.status, 200);
    const state = reply.body as State;
    // Current behavior, pinned on purpose: the reply is the state the route built
    // BEFORE it posted, so it still says `posted: false`. The client covers for it
    // (post-result.tsx keeps its own `postedNow`), and the next /state says true.
    // Changing this is a product decision, not a refactor.
    assert.equal(state['posted'], false);
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0]?.id, 't1_thread');
    assert.equal(submitted[0]?.runAs, 'USER');
    assert.ok(submitted[0]?.text.startsWith(`**${APP_NAME} #${String(state['dayNumber'])}**:`), submitted[0]?.text);
    assert.ok(submitted[0]?.text.includes('cats were never in doubt'), 'the hot take is part of the comment');
    assert.equal(fake.ops.hGet(commentedKey(POST), 'alice'), 'done:v3:t1_posted1');
    assert.equal(statsOf('comments'), '1');
    const next = await quietly(() => callRoute(POST, 'alice', 'GET', '/state'));
    assert.equal((next.body as State)['posted'], true, 'the next /state knows');
    matchesGolden('comment-posted', reply.body);
  });

  it('a second request does not post again', async () => {
    await seedWithThread();
    await comment('alice');
    const again = await comment('alice');
    assert.equal(again.status, 200);
    assert.equal((again.body as State)['posted'], true);
    assert.equal(submitted.length, 1);
    assert.equal(statsOf('comments'), '1');
  });

  it('when Reddit posts it as the app instead of the player: removed, the claim released, a 403', async () => {
    await seedWithThread();
    authorOf = () => 'subclash-app';
    const reply = await comment('alice');
    assert.equal(reply.status, 403);
    assert.deepEqual(reply.body, error("Posting as you isn't enabled for this app yet."));
    assert.deepEqual(deleted, ['t1_posted1']);
    assert.equal(fake.ops.hGet(commentedKey(POST), 'alice'), undefined, 'the player can try again');
    assert.equal(statsOf('comments'), undefined);
  });

  it('refuses a logged-out viewer, someone who has not played, and a missing result thread', async () => {
    await seedWithThread();
    const loggedOut = await comment(undefined);
    assert.equal(loggedOut.status, 401);
    assert.deepEqual(loggedOut.body, error('Log in to Reddit to play'));

    const notPlayed = await comment('bob');
    assert.equal(notPlayed.status, 400);
    assert.deepEqual(notPlayed.body, error('Play the game first'));

    fake.ops.del(promptCommentKey(POST));
    const noThread = await comment('alice');
    assert.equal(noThread.status, 503);
    assert.deepEqual(noThread.body, error('The result thread is not ready. Try again shortly.'));
    assert.equal(submitted.length, 0);
  });

  it('is a 400 when the request has no post', async () => {
    assert.equal((await comment('alice', undefined, NO_POST)).status, 400);
  });

  it('is refused on a closed edition and on a moderator test edition, whatever else is true', async () => {
    await seedWithThread({ closedOnly: true });
    const closed = await comment('alice');
    assert.equal(closed.status, 409);
    assert.deepEqual(closed.body, error('This edition has closed to new comments.'));

    fake.reset();
    await seedEdition(fake, { postId: 't3_test', day: TODAY, players: [alice, ...crowd(3)], test: true, promptCommentId: 't1_thread' });
    const test = await comment('alice', undefined, 't3_test');
    assert.equal(test.status, 403);
    assert.deepEqual(test.body, error('Sharing is disabled on moderator test posts.'));
    assert.equal(submitted.length, 0);
  });

  it('a completed marker is reported as posted, with no new comment', async () => {
    await seedWithThread();
    setMarker(fake, 'comment', POST, 'alice', 'done:v3:t1_earlier');
    const reply = await comment('alice');
    assert.equal(reply.status, 200);
    assert.equal((reply.body as State)['posted'], true);
    assert.equal(submitted.length, 0);
  });

  it('keeps the day lookup it needs: an edition with no day cannot be commented on', async () => {
    await seedWithThread();
    fake.ops.del(dayKey(POST));
    const reply = await comment('alice');
    assert.equal(reply.status, 409);
  });

  it('a deleted edition is not commented on', async () => {
    await seedWithThread({ deleted: true });
    const reply = await comment('alice');
    assert.notEqual(reply.status, 200);
    assert.equal(submitted.length, 0);
    assert.ok(fake.has(postDeletedKey(POST)));
  });
});
