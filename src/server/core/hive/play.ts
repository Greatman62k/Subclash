import { redis } from '@devvit/web/server';
import type { Pick } from '../../../shared/game';
import {
  BATTLES_PER_DAY,
  gameDayFor,
  streakAfterPlay,
} from '../../../shared/game';
import { aggregateRetentionSeconds, ensureAggregateMigrated, int } from './aggregate';
import {
  TEST_POST_TTL_SECONDS,
  USER_DATA_TTL_SECONDS,
  aggKey,
  aggVersionKey,
  closedKey,
  postDeletedKey,
  resultsKey,
} from './keys';

export type CommitPlay = {
  picks: Pick[];
  day: number;
  streakKey: string;
  testPost?: boolean;
};

export type CommitPlayResult = {
  claimed: boolean;
  storedRaw?: string;
  streak: number;
  closed?: boolean;
};

/**
 * Atomically stores the user's play, advances all three crowd counters and
 * updates their streak. A Redis failure or concurrent write commits none of
 * those changes, so a retry cannot leave a claimed-but-untallied play behind.
 * Only this player's own keys are WATCHed, so any number of players can lock
 * in at the same moment without conflicting; only a double submit by the same
 * player retries.
 */
export const commitPlay = async (
  postId: string,
  username: string,
  input: CommitPlay
): Promise<CommitPlayResult> => {
  if (
    input.picks.length !== BATTLES_PER_DAY ||
    input.picks.some((pick) =>
      (pick.side !== 'A' && pick.side !== 'B') ||
      !Number.isSafeInteger(pick.guessA) || pick.guessA < 0 || pick.guessA > 100
    )
  ) {
    throw new Error('Cannot commit an invalid play');
  }
  await ensureAggregateMigrated(postId);
  const resultKey = resultsKey(postId);
  const aggregateKey = aggKey(postId);
  for (let attempt = 0; attempt < 5; attempt++) {
    // WATCH only keys that no other player writes: this player's own streak hash
    // (every commit writes it, so two submits from one player still collide and
    // the loser re-reads the stored play) and the rarely written closed/deleted
    // flags. The plays hash and the crowd counters are shared by every player,
    // so watching them made simultaneous players abort each other's commits.
    const tx = await redis.watch(input.streakKey, closedKey(postId), postDeletedKey(postId));
    try {
      const [existing, previousStreak, closed, deleted] = await Promise.all([
        redis.hGet(resultKey, username),
        redis.hGetAll(input.streakKey),
        redis.get(closedKey(postId)),
        redis.get(postDeletedKey(postId)),
      ]);
      if (deleted) {
        await tx.unwatch();
        return { claimed: false, closed: true, streak: int(previousStreak['count']) };
      }
      if (closed || input.day !== gameDayFor(new Date())) {
        await tx.unwatch();
        return { claimed: false, closed: true, streak: int(previousStreak['count']) };
      }
      if (existing !== undefined && existing !== null) {
        await tx.unwatch();
        const count = int(previousStreak['count']);
        return { claimed: false, storedRaw: existing, streak: count };
      }

      const lastRaw = previousStreak['last'];
      const lastParsed = lastRaw === undefined ? Number.NaN : Number(lastRaw);
      const nextStreak = streakAfterPlay(
        Number.isSafeInteger(lastParsed) ? lastParsed : null,
        int(previousStreak['count']),
        input.day
      );
      const streak = nextStreak.count;
      const streakLast = nextStreak.last;

      const payload = JSON.stringify({ picks: input.picks, streak });
      await tx.multi();
      await tx.hSet(resultKey, { [username]: payload });
      // This hash is created only when the first player locks in, after the
      // post metadata retention pass. Set its lifetime in the same commit.
      await tx.expire(resultKey, input.testPost ? TEST_POST_TTL_SECONDS : USER_DATA_TTL_SECONDS);
      // Atomic increments: concurrent commits add up instead of overwriting
      // each other's read-then-write totals.
      await tx.hIncrBy(aggregateKey, 'n', 1);
      for (let i = 0; i < BATTLES_PER_DAY; i++) {
        await tx.hIncrBy(aggregateKey, `${input.picks[i]?.side === 'A' ? 'a' : 'b'}${i}`, 1);
      }
      await tx.hSet(input.streakKey, {
        last: String(streakLast),
        count: String(streak),
      });
      // The aggregate is created by the first play, after the post's retention
      // pass, so its lifetime is set here, together with its version marker
      // (aggregate first; see aggregateRetentionSeconds).
      await tx.expire(aggregateKey, aggregateRetentionSeconds(Boolean(input.testPost)));
      await tx.expire(aggVersionKey(postId), aggregateRetentionSeconds(Boolean(input.testPost)));
      // Temporary test streaks are disposable too.
      await tx.expire(input.streakKey, input.testPost ? TEST_POST_TTL_SECONDS : USER_DATA_TTL_SECONDS);
      const committed = await tx.exec();
      if (committed !== null) {
        return { claimed: true, storedRaw: payload, streak };
      }
    } catch (error) {
      // A failure before EXEC discards queued commands; release WATCH explicitly.
      try { await tx.unwatch(); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }
  throw new Error('Could not commit play after repeated concurrent updates');
};
