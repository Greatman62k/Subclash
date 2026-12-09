import { describe, it, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { claimDailyCreation, updateOwnedDailyState, DAILY_LEASE_MS } from './core/post/daily-state.js';
import { createFakeRedis } from './fake-redis.js';

/**
 * How often a failed daily build is retried. The cron runs every 15 minutes and the lease is 20, so
 * the run right after a failure finds the lease still held and a retry comes on the run after that:
 * every 30 minutes. That is deliberate, and these tests pin it so a change to either number is a
 * decision rather than an accident.
 */
const fake = createFakeRedis(1);
const DAY = 7;
const CRON_MS = 15 * 60 * 1000;
const at = (hour: number, minute: number) => Date.UTC(2026, 11, 10, hour, minute);

describe('the daily post lease (retry cadence after a failed build)', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => {
    fake.reset();
    mock.timers.enable({ apis: ['Date'], now: at(14, 0) });
  });
  afterEach(() => mock.timers.reset());

  const fail = async (owner: string) =>
    updateOwnedDailyState(DAY, owner, { status: 'pending', owner, updatedAt: Date.now() });

  it('refuses the cron run 15 minutes after a failure and retries on the one after', async () => {
    const first = await claimDailyCreation(DAY);
    assert.ok(first, '14:00 takes the lease');
    assert.equal(await fail(first.owner), true);
    mock.timers.tick(CRON_MS);
    assert.equal(await claimDailyCreation(DAY), null, '14:15 is still inside the lease');
    mock.timers.tick(CRON_MS);
    const retry = await claimDailyCreation(DAY);
    assert.ok(retry, '14:30 retries');
    assert.notEqual(retry.owner, first.owner);
  });

  it('the lease is measured from the failure, not from the claim', async () => {
    const first = await claimDailyCreation(DAY);
    assert.ok(first);
    mock.timers.tick(10 * 60 * 1000);
    assert.equal(await fail(first.owner), true); // fails at 14:10
    mock.timers.tick(DAILY_LEASE_MS - 1);
    assert.equal(await claimDailyCreation(DAY), null, 'one millisecond short of 20 minutes after the failure');
    mock.timers.tick(1);
    assert.ok(await claimDailyCreation(DAY), 'at 20 minutes after the failure');
  });

  it('a crash, which never records a failure, is retried on the same schedule from the claim', async () => {
    assert.ok(await claimDailyCreation(DAY));
    mock.timers.tick(CRON_MS);
    assert.equal(await claimDailyCreation(DAY), null);
    mock.timers.tick(CRON_MS);
    assert.ok(await claimDailyCreation(DAY));
  });

  it('keeps the prepared battles across a retry, so a failure after preparing never rebuilds them', async () => {
    const first = await claimDailyCreation(DAY);
    assert.ok(first);
    const battles = [{ a: 'cats', b: 'dogs' }] as never;
    await updateOwnedDailyState(DAY, first.owner, { status: 'prepared', owner: first.owner, updatedAt: Date.now(), battles });
    mock.timers.tick(2 * CRON_MS);
    const retry = await claimDailyCreation(DAY);
    assert.ok(retry);
    assert.equal(retry.previous?.status, 'prepared');
    assert.equal(retry.previous?.battles?.length, 1);
  });

  it('carries the post\'s id into the retry, so it can be read by id', async () => {
    const first = await claimDailyCreation(DAY);
    assert.ok(first);
    const battles = [{ a: 'cats', b: 'dogs' }] as never;
    await updateOwnedDailyState(DAY, first.owner, { status: 'prepared', owner: first.owner, updatedAt: Date.now(), battles, postId: 't3_made' });
    mock.timers.tick(2 * CRON_MS);
    const retry = await claimDailyCreation(DAY);
    assert.equal(retry?.previous?.postId, 't3_made');
    mock.timers.tick(2 * CRON_MS);
    const again = await claimDailyCreation(DAY);
    assert.equal(again?.previous?.postId, 't3_made', 'and through a second retry');
  });

  it('a completed day is never claimed again, however long after', async () => {
    const first = await claimDailyCreation(DAY);
    assert.ok(first);
    await updateOwnedDailyState(DAY, first.owner, { status: 'complete', owner: first.owner, updatedAt: Date.now(), postId: 't3_x' });
    mock.timers.tick(6 * 60 * 60 * 1000);
    assert.equal(await claimDailyCreation(DAY), null);
  });

  it('an attempt that lost its lease cannot overwrite the one that took over', async () => {
    const first = await claimDailyCreation(DAY);
    assert.ok(first);
    mock.timers.tick(DAILY_LEASE_MS);
    const second = await claimDailyCreation(DAY);
    assert.ok(second);
    assert.equal(await fail(first.owner), false, 'the slow first attempt is turned away');
    assert.equal(await updateOwnedDailyState(DAY, second.owner, { status: 'complete', owner: second.owner, updatedAt: Date.now() }), true);
  });
});
