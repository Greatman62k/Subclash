import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ErrorBody, GameState, Pick } from '../../../shared/game';
import { BATTLES_PER_DAY, clampPercent } from '../../../shared/game';
import { readGate } from '../../core/edition';
import { commitPlay, streakKey, testStreakKey } from '../../core/hive';
import { recordPlay } from '../../core/stats';
import { buildState } from './build-state';
import { fail } from './common';
import { isPick } from './stored-play';

export const play = new Hono();

const readPicks = (body: unknown): Pick[] | null => {
  // Anything that is not an object with a picks array (a missing or invalid
  // JSON body, say) is a bad request, not a server error.
  const list: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'picks') : null;
  if (!Array.isArray(list) || list.length !== BATTLES_PER_DAY) {
    return null;
  }
  const picks: Pick[] = [];
  for (const raw of list as unknown[]) {
    if (!isPick(raw) || !Number.isFinite(raw.guessA)) {
      return null;
    }
    picks.push({
      side: raw.side,
      guessA: Math.round(clampPercent(raw.guessA)),
    });
  }
  return picks;
};

play.post('/play', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorBody>(fail('postId is missing from context'), 400);
  }

  try {
    const username = await reddit.getCurrentUsername();
    if (!username) {
      return c.json<ErrorBody>(fail('Log in to Reddit to play'), 401);
    }

    const picks = readPicks(await c.req.json().catch(() => null));
    if (!picks) {
      return c.json<ErrorBody>(fail('Invalid picks'), 400);
    }

    const { day, test, closed } = await readGate(postId);
    if (day === null) {
      return c.json<ErrorBody>(fail('This edition is not ready yet'), 503);
    }
    if (closed) {
      return c.json<ErrorBody>(fail('This edition has closed. You can still view its results.'), 409);
    }
    const committed = await commitPlay(postId, username, {
      picks,
      day,
      streakKey: test ? testStreakKey(postId, username) : streakKey(username),
      testPost: test,
    });
    if (committed.closed) {
      return c.json<ErrorBody>(fail('This edition has closed. You can still view its results.'), 409);
    }
    if (committed.claimed && !test) await recordPlay(day);
    return c.json<GameState>(await buildState(postId, username));
  } catch (error) {
    console.error('play failed', error);
    return c.json<ErrorBody>(
      fail('Could not save your picks. Try again.'),
      500
    );
  }
});
