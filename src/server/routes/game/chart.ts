import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type { ErrorBody, GameState } from '../../../shared/game';
import { chartSubject, isCell } from '../../../shared/chart';
import { publicBattle } from '../../content';
import { placeOnChart } from '../../core/chart';
import { loadFrame, readGate } from '../../core/edition';
import { resultsKey } from '../../core/hive';
import { together } from '../../core/together';
import { buildState } from './build-state';
import { fail } from './common';
import { parseStored } from './stored-play';

export const chart = new Hono();

chart.post('/chart', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorBody>(fail('postId is missing from context'), 400);
  }

  try {
    const username = await reddit.getCurrentUsername();
    if (!username) {
      return c.json<ErrorBody>(fail('Log in to Reddit to place it'), 401);
    }
    const gate = await readGate(postId);
    if (gate.day === null || gate.closed) {
      return c.json<ErrorBody>(fail('This edition has closed to chart votes.'), 409);
    }
    const day = gate.day;
    const body: unknown = await c.req.json().catch(() => null);
    const cell: unknown =
      typeof body === 'object' && body !== null
        ? Reflect.get(body, 'cell')
        : null;
    if (!isCell(cell)) {
      return c.json<ErrorBody>(fail('Pick one of the nine squares'), 400);
    }
    // Two things must be true before a square is taken: the player has played,
    // and the day has a chart. Neither needs the whole state, so the state is
    // built once, for the reply, after the vote is in.
    const [frame, stored] = await together([
      () => loadFrame(postId),
      () => redis.hGet(resultsKey(postId), username).then(parseStored),
    ]);
    if (!stored) return c.json<ErrorBody>(fail('Play the game first'), 400);
    if (!chartSubject(day, frame.battles.map(publicBattle))) {
      return c.json<ErrorBody>(fail('No chart today'), 400);
    }
    const placed = await placeOnChart(postId, username, cell, day, frame.test);
    if (!placed) return c.json<ErrorBody>(fail('This edition has closed to chart votes.'), 409);
    return c.json<GameState>(await buildState(postId, username));
  } catch (error) {
    console.error('chart failed', error);
    return c.json<ErrorBody>(fail('Could not place it. Try again.'), 500);
  }
});
