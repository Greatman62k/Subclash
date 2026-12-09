import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { redis } from '@devvit/web/server';
import { createFakeRedis } from './fake-redis.js';
import { TODAY, crowd, seedEdition } from './edition-fixtures.js';
import { finalizePost } from './core/finalize.js';
import { bestKey, closedKey, finalizeCursorKey, finalizedKey, finalizedUsersKey, postDeletedKey, scoreDistKey } from './core/hive/keys.js';

/**
 * Finalizing is exactly-once per player: a player's bests, XP, marker and score
 * count are committed together or not at all. These tests run the whole of
 * finalizePost on a Redis with real WATCH/EXEC behaviour, through the ways a run
 * really gets repeated or cut short, and hold the outcome to a clean run's.
 */
const POST = 't3_once';
const PLAYERS = 60;
const SMALL = { batchSize: 20, saveEveryPages: 1 };

const fake = createFakeRedis(5, { virtualClock: true });
const real = redis as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
const undo: Array<() => void> = [];

/** Wraps one client method for the test; undone after it. */
const wrap = (name: string, around: (original: (...args: unknown[]) => Promise<unknown>, ...args: unknown[]) => Promise<unknown>) => {
  const original = real[name] as (...args: unknown[]) => Promise<unknown>;
  real[name] = (...args: unknown[]) => around(original, ...args);
  undo.push(() => { real[name] = original; });
};

/** Runs `hook` after the Nth read of a player's bests hash has come back: after the reads, before EXEC. */
const afterBestsRead = (nth: number, hook: () => void) => {
  let seen = 0;
  wrap('hGetAll', async (original, ...args) => {
    const result = await original(...args);
    if (typeof args[0] === 'string' && args[0].startsWith('user:') && args[0].endsWith(':best') && ++seen === nth) hook();
    return result;
  });
};

const seed = async () => {
  await seedEdition(fake, { postId: POST, day: TODAY, players: crowd(PLAYERS), skipWar: true });
};

const names = (): string[] => crowd(PLAYERS).map((player) => player.username);

/** Everything finalizing writes that a player could be counted in. */
const snapshot = () => ({
  bests: Object.fromEntries(names().map((name) => [name, fake.ops.hGetAll(bestKey(name))])),
  scoreCounts: fake.ops.hGetAll(scoreDistKey(POST)),
  marked: Object.keys(fake.ops.hGetAll(finalizedUsersKey(POST))).sort(),
});

const countedPlayers = (): number =>
  Object.values(fake.ops.hGetAll(scoreDistKey(POST))).reduce((sum, count) => sum + Number(count), 0);

/** Lets the virtual clock run on, to show that nothing is left in flight: it only moves while something awaits. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 50));

const quiet = async <T>(run: () => Promise<T>): Promise<T> => {
  const log = console.log;
  const error = console.error;
  console.log = () => undefined;
  console.error = () => undefined;
  try {
    return await run();
  } finally {
    console.log = log;
    console.error = error;
  }
};

/** The outcome of a plain, undisturbed run: what every disturbed run must end up equal to. */
const reference = async () => {
  fake.reset();
  await seed();
  assert.equal(await finalizePost(POST, TODAY, SMALL), 'finalized');
  return snapshot();
};

describe('finalizePost scores every player once, however it is repeated or cut short', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());
  afterEach(() => { while (undo.length) undo.pop()?.(); });

  it('the reference run scores everyone, once', async () => {
    const clean = await reference();
    assert.equal(clean.marked.length, PLAYERS);
    assert.equal(countedPlayers(), PLAYERS);
    assert.ok(Object.values(clean.bests).every((best) => Number(best['day']) > 0 && Number(best['xp']) > 0));
  });

  it('scores a player once when the scan hands them over twice inside one batch', async () => {
    const clean = await reference();
    fake.reset();
    await seed();
    // Every name twice, side by side: both visits run at the same moment, in the same batch.
    wrap('hScan', async (original, ...args) => {
      const page = (await original(...args)) as { cursor: number; fieldValues: unknown[] };
      return { ...page, fieldValues: page.fieldValues.flatMap((entry) => [entry, entry]) };
    });
    assert.equal(await finalizePost(POST, TODAY, SMALL), 'finalized');
    assert.deepStrictEqual(snapshot(), clean, 'bests, XP, score counts and markers are those of the clean run');
    // The race was real: both visits read "not scored yet" and queued a commit. Only one EXEC
    // went through (the fake logs a command when it is queued, so the other is in the log too).
    const queued = fake.callLog.filter((call) => call.queued && call.name === 'hSet' && call.key?.endsWith(':best'));
    assert.equal(queued.length, 2 * PLAYERS, 'every player had two commits attempted');
  });

  it('scores a player once when two finalize runs overlap on the same edition', async () => {
    const clean = await reference();
    fake.reset();
    await seed();
    const statuses = await quiet(() => Promise.all([finalizePost(POST, TODAY, SMALL), finalizePost(POST, TODAY, SMALL)]));
    assert.deepStrictEqual(statuses, ['finalized', 'finalized']);
    assert.deepStrictEqual(snapshot(), clean);
    assert.equal(fake.has(finalizeCursorKey(POST)), false, 'no saved place is left behind');
    assert.equal(await finalizePost(POST, TODAY, SMALL), 'finalized', 'and a later call finds nothing to do');
    assert.deepStrictEqual(snapshot(), clean);
  });

  it('commits a player completely or not at all when the edition is deleted mid-run', async () => {
    await seed();
    // The delete lands after the 30th bests read: the second batch has read, and not yet committed.
    afterBestsRead(30, () => fake.ops.set(postDeletedKey(POST), '1'));
    assert.equal(await quiet(() => finalizePost(POST, TODAY, SMALL)), 'deleted');
    const after = snapshot();
    assert.ok(after.marked.length > 0 && after.marked.length < PLAYERS, `some, not all, were committed (${after.marked.length})`);
    // The three records of a player's commit agree: marker, bests and score count.
    assert.equal(countedPlayers(), after.marked.length, 'a score count for exactly the marked players');
    const withBests = names().filter((name) => Object.keys(after.bests[name] ?? {}).length > 0);
    assert.deepStrictEqual(withBests.sort(), after.marked, 'bests for exactly the marked players');
    assert.equal(fake.has(finalizedKey(POST)), false, 'the edition is not marked finalized');

    // And nothing more happens once it is known to be deleted.
    const before = fake.callLog.length;
    assert.equal(await quiet(() => finalizePost(POST, TODAY, SMALL)), 'deleted');
    assert.deepStrictEqual(snapshot(), after);
    assert.equal(fake.callLog.slice(before).some((call) => call.queued), false, 'no write was queued');
  });

  it('writes nothing for anyone when the edition is deleted before the first player is committed', async () => {
    await seed();
    afterBestsRead(1, () => fake.ops.set(postDeletedKey(POST), '1'));
    assert.equal(await quiet(() => finalizePost(POST, TODAY, SMALL)), 'deleted');
    assert.deepStrictEqual(snapshot().marked, []);
    assert.equal(countedPlayers(), 0);
    assert.equal(fake.has(finalizedKey(POST)), false);
    assert.equal(fake.has(closedKey(POST)), true, 'closed before it was deleted, as it should be');
  });

  it('ends up equal to a clean run after a crash between commits, and a rerun', async () => {
    const clean = await reference();
    fake.reset();
    await seed();
    // The connection drops at one player's commit, while the rest of the batch is committing.
    afterBestsRead(5, () => fake.failNextExec());
    await assert.rejects(quiet(() => finalizePost(POST, TODAY, SMALL)), /redis down/);
    // The rest of that batch finished before the run rejected: nothing is left in flight, so
    // waiting changes nothing.
    const crashed = snapshot();
    await settle();
    assert.deepStrictEqual(snapshot(), crashed, 'nothing is still committing after the run rejected');
    assert.ok(crashed.marked.length < PLAYERS, 'the crash left work undone');
    assert.ok(crashed.marked.length >= SMALL.batchSize - 1, 'the rest of the failing batch was committed first');
    assert.equal(countedPlayers(), crashed.marked.length, 'but nobody half-committed');
    assert.equal(fake.has(finalizedKey(POST)), false);

    assert.equal(await finalizePost(POST, TODAY, SMALL), 'finalized');
    assert.deepStrictEqual(snapshot(), clean);
  });

  it('ends up equal to a clean run when a rerun starts the moment a crashed run rejects', async () => {
    const clean = await reference();
    fake.reset();
    await seed();
    afterBestsRead(5, () => fake.failNextExec());
    await assert.rejects(quiet(() => finalizePost(POST, TODAY, SMALL)), /redis down/);
    // No settling, and none needed: the crashed run has nothing left in flight to overlap the rerun.
    assert.equal(await finalizePost(POST, TODAY, SMALL), 'finalized');
    const rerun = snapshot();
    await settle();
    assert.deepStrictEqual(snapshot(), rerun, 'and nothing from the crashed run lands after the rerun');
    assert.deepStrictEqual(rerun, clean);
  });
});
