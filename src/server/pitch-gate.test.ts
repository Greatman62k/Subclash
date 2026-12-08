import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeRedis } from './fake-redis';
import {
  TODAY, callRoute, crowd, freezeTime, picksFor, quietly, seedEdition, unfreezeTime,
} from './edition-fixtures';
import type { PlayerSeed } from './edition-fixtures';
import { dayKey, pitchedKey, postDeletedKey } from './core/hive/keys';

/**
 * What POST /pitch checks before it touches Reddit: the edition must exist, be
 * open, and not be a moderator test edition. Those checks come after the pitch
 * is read from the body and before anything is claimed, so a refused pitch
 * leaves no trace. (The rest of /pitch reads Reddit to validate a pitch and
 * needs a Reddit stub of its own; the game-routes characterization says why.)
 *
 * This pins the order and the answers of those gates, so that loading the
 * edition's day, test flag and closed marker together cannot change them.
 */
const fake = createFakeRedis(1, { virtualClock: true });
const POST = 't3_today';
const alice: PlayerSeed = { username: 'alice', picks: picksFor('ABA'), streak: 3 };
const PITCH = { a: 'cats', b: 'dogs', metric: 'size' };

/** `postId` null is a request with no post in its context (undefined would just mean the default post). */
const pitch = (user: string | undefined, body: unknown = PITCH, postId: string | null = POST) =>
  quietly(() => callRoute(postId ?? undefined, user, 'POST', '/pitch', body));
const error = (message: string) => ({ status: 'error', message });
const seed = (extra: Partial<Parameters<typeof seedEdition>[1]> = {}) =>
  seedEdition(fake, { postId: POST, day: TODAY, players: [...crowd(12), alice], ...extra });

describe('POST /pitch, before it reaches Reddit', () => {
  before(() => { freezeTime(); fake.install(); });
  after(() => { fake.restore(); unfreezeTime(); });
  beforeEach(() => fake.reset());

  it('is a 400 when the request has no post, and a 401 for a logged-out viewer', async () => {
    await seed();
    assert.equal((await pitch('alice', PITCH, null)).status, 400);
    const loggedOut = await pitch(undefined);
    assert.equal(loggedOut.status, 401);
    assert.deepEqual(loggedOut.body, error('Log in to Reddit to pitch a battle'));
  });

  it('is a 400 for a pitch that is not valid, before the edition is looked at', async () => {
    // No edition at all: a bad pitch is still told what is wrong with it, not that the edition is missing.
    const reply = await pitch('alice', { a: 'cats', b: 'cats', metric: 'size' });
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body, error('Enter two different subreddit names, like cats and dogs.'));
  });

  it('is a 409 once the edition is closed early, on its own day', async () => {
    await seed({ closedOnly: true });
    const reply = await pitch('alice');
    assert.equal(reply.status, 409);
    assert.deepEqual(reply.body, error('This edition has closed to new pitches.'));
    assert.equal(fake.has(pitchedKey(POST)), false, 'nothing was claimed');
  });

  it('is a 409 once the date has moved on, with no closed marker at all', async () => {
    await seed({ day: TODAY - 1 });
    const reply = await pitch('alice');
    assert.equal(reply.status, 409);
    assert.deepEqual(reply.body, error('This edition has closed to new pitches.'));
  });

  it('is a 409 for a post with no edition day recorded', async () => {
    const reply = await pitch('alice');
    assert.equal(reply.status, 409);
    assert.deepEqual(reply.body, error('This edition has closed to new pitches.'));
  });

  it('is a 409 for a deleted edition (its day went with it)', async () => {
    await seed({ deleted: true });
    fake.ops.del(dayKey(POST));
    assert.equal(fake.ops.get(postDeletedKey(POST)), '1');
    const reply = await pitch('alice');
    assert.equal(reply.status, 409);
  });

  it('is a 403 on a moderator test edition, and nothing is claimed', async () => {
    await seed({ test: true });
    const reply = await pitch('alice');
    assert.equal(reply.status, 403);
    assert.deepEqual(reply.body, error('Pitches are disabled on moderator test posts.'));
    assert.equal(fake.has(pitchedKey(POST)), false);
  });

  it('a closed test edition is told it is closed, not that it is a test: closed is checked first', async () => {
    await seed({ test: true, closedOnly: true });
    const reply = await pitch('alice');
    assert.equal(reply.status, 409);
    assert.deepEqual(reply.body, error('This edition has closed to new pitches.'));
  });
});
