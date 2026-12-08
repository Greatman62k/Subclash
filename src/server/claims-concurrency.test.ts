import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isCompletedInteractionClaim } from './claim-utils.js';
import {
  claimComment,
  claimPitch,
  completeComment,
  forgetPostedComment,
  releaseComment,
  rememberPostedComment,
} from './core/claims.js';
import { commentedKey, interactionGuardKey, pitchCommentDeletedKey, postDeletedKey, userCommentRefKey, userCommentsKey } from './core/hive/keys.js';
import { createFakeRedis } from './fake-redis.js';

const fake = createFakeRedis();
const POST = 't3_claims';
const marker = (user: string) => fake.ops.hGet(commentedKey(POST), user);
const staleToken = () => `pending:${Date.now() - 10 * 60 * 1000}:old`;

describe('one-time comment markers under simultaneous players', () => {
  before(() => fake.install());
  after(() => fake.restore());
  beforeEach(() => fake.reset());

  for (const players of [10, 50, 1000]) {
    it(`gives each of ${players} players who claim at once their own claim`, async () => {
      const tokens = await Promise.all(Array.from({ length: players }, (_, i) => claimComment(POST, `p${i}`)));
      assert.ok(tokens.every((token) => token !== null));
      assert.equal(new Set(tokens).size, players);
      assert.equal(Object.keys(fake.ops.hGetAll(commentedKey(POST))).length, players);
      assert.ok((fake.ttl(commentedKey(POST)) ?? 0) > 0);
    });
  }

  it('hands a player who claims twice at once exactly one claim', async () => {
    const tokens = await Promise.all(Array.from({ length: 20 }, () => claimComment(POST, 'solo')));
    assert.equal(tokens.filter((token) => token !== null).length, 1);
  });

  it('completes the claims of 1000 players who finish at once', async () => {
    const tokens = await Promise.all(Array.from({ length: 1000 }, (_, i) => claimComment(POST, `p${i}`)));
    const done = await Promise.all(tokens.map((token, i) => completeComment(POST, `p${i}`, token ?? '', `t1_c${i}`)));
    assert.ok(done.every(Boolean));
    for (const i of [0, 499, 999]) assert.ok(isCompletedInteractionClaim(marker(`p${i}`)));
    assert.equal(await claimComment(POST, 'p7'), null, 'a completed player cannot claim again');
  });

  it('releases the claims of 200 players who give up at once', async () => {
    const tokens = await Promise.all(Array.from({ length: 200 }, (_, i) => claimComment(POST, `p${i}`)));
    const released = await Promise.all(tokens.map((token, i) => releaseComment(POST, `p${i}`, token ?? '')));
    assert.ok(released.every(Boolean));
    assert.deepEqual(fake.ops.hGetAll(commentedKey(POST)), {});
  });

  it('remembers the comments of 1000 players who post at once', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 1000 }, (_, i) => rememberPostedComment(`t1_c${i}`, POST, `p${i}`, 'share'))
    );
    assert.equal(results.filter((r) => r.status === 'rejected').length, 0);
    assert.ok(results.every((r) => r.status === 'fulfilled' && r.value === true));
    assert.equal(Object.keys(fake.ops.hGetAll(userCommentsKey(POST))).length, 1000);
    assert.ok(fake.has(userCommentRefKey('t1_c999')));
  });

  it('refuses to remember a comment once the post is deleted', async () => {
    fake.ops.set(postDeletedKey(POST), '1');
    assert.equal(await rememberPostedComment('t1_gone', POST, 'p1', 'share'), false);
    assert.equal(fake.has(userCommentRefKey('t1_gone')), false);
  });

  it('lets only one of two simultaneous callers reclaim an expired lease', async () => {
    fake.ops.hSet(commentedKey(POST), { u: staleToken() });
    const tokens = await Promise.all([claimComment(POST, 'u'), claimComment(POST, 'u')]);
    assert.equal(tokens.filter((token) => token !== null).length, 1);
    assert.ok(marker('u')?.startsWith('pending:'));
  });

  it('does not let the old owner complete a lease that was reclaimed', async () => {
    const old = staleToken();
    fake.ops.hSet(commentedKey(POST), { u: old });
    const fresh = await claimComment(POST, 'u');
    assert.ok(fresh);
    assert.equal(await completeComment(POST, 'u', old, 't1_late'), false);
    assert.equal(marker('u'), fresh);
    assert.equal(await completeComment(POST, 'u', fresh, 't1_ok'), true);
    assert.equal(marker('u'), 'done:v3:t1_ok');
  });

  it('gives up a pitch claim separately from a comment claim', async () => {
    assert.ok(await claimComment(POST, 'u'));
    assert.ok(await claimPitch(POST, 'u'));
    assert.equal(await claimPitch(POST, 'u'), null);
  });

  it('does not complete a claim for a comment deleted in the meantime', async () => {
    const token = await claimComment(POST, 'u');
    fake.ops.set(pitchCommentDeletedKey('t1_deleted'), '1');
    assert.equal(await completeComment(POST, 'u', token ?? '', 't1_deleted'), false);
    assert.equal(marker('u'), undefined, 'the marker is cleared so the player can try again');
  });

  it('claims nothing once the post is deleted', async () => {
    fake.ops.set(postDeletedKey(POST), '1');
    assert.equal(await claimComment(POST, 'u'), null);
    assert.equal(marker('u'), undefined);
  });

  describe('forgetting a deleted comment', () => {
    const post = async (user: string, commentId: string) => {
      const token = await claimComment(POST, user);
      assert.ok(await rememberPostedComment(commentId, POST, user, 'share'));
      assert.ok(await completeComment(POST, user, token ?? '', commentId));
    };

    it('clears the marker, reference and index entry, once', async () => {
      await post('u', 't1_mine');
      const reference = await forgetPostedComment('t1_mine', POST);
      assert.equal(reference?.username, 'u');
      assert.equal(marker('u'), undefined);
      assert.equal(fake.has(userCommentRefKey('t1_mine')), false);
      assert.equal(fake.ops.hGet(userCommentsKey(POST), 't1_mine'), undefined);
      assert.equal(await forgetPostedComment('t1_mine', POST), null, 'a repeated delivery changes nothing');
    });

    it('never clears a newer comment by the same player', async () => {
      await post('u', 't1_old');
      await forgetPostedComment('t1_old', POST);
      await post('u', 't1_new');
      await forgetPostedComment('t1_old', POST);
      assert.equal(marker('u'), 'done:v3:t1_new');
    });

    it('works while hundreds of other players are claiming', async () => {
      await post('u', 't1_mine');
      const [forgotten, tokens] = await Promise.all([
        forgetPostedComment('t1_mine', POST),
        Promise.all(Array.from({ length: 500 }, (_, i) => claimComment(POST, `p${i}`))),
      ]);
      assert.equal(forgotten?.username, 'u');
      assert.ok(tokens.every((token) => token !== null));
      assert.equal(marker('u'), undefined);
    });

    it('serializes a deletion against the same player finishing', async () => {
      const token = await claimComment(POST, 'u');
      assert.ok(await rememberPostedComment('t1_race', POST, 'u', 'share'));
      const [forgotten, completed] = await Promise.all([
        forgetPostedComment('t1_race', POST),
        completeComment(POST, 'u', token ?? '', 't1_race'),
      ]);
      assert.equal(forgotten?.username, 'u');
      // Either order is consistent: the deletion clears a pending lease, which then cannot complete,
      // or the completion lands first and the deletion clears it.
      assert.equal(marker('u'), undefined);
      assert.equal(typeof completed, 'boolean');
    });
  });

  it('never WATCHes a hash that every player writes', async () => {
    const tokens = await Promise.all(Array.from({ length: 100 }, (_, i) => claimComment(POST, `p${i}`)));
    await Promise.all(tokens.map((_token, i) => rememberPostedComment(`t1_c${i}`, POST, `p${i}`, 'share')));
    await Promise.all(tokens.map((token, i) => completeComment(POST, `p${i}`, token ?? '', `t1_c${i}`)));
    await Promise.all(Array.from({ length: 20 }, (_, i) => forgetPostedComment(`t1_c${i}`, POST)));
    assert.ok(fake.watchedKeys.size > 0);
    for (const shared of [commentedKey(POST), `h:${POST}:pitched`, userCommentsKey(POST)]) {
      assert.equal(fake.watchedKeys.has(shared), false, `${shared} must not be WATCHed`);
    }
    assert.ok(fake.watchedKeys.has(interactionGuardKey(commentedKey(POST), 'p0')));
  });
});
