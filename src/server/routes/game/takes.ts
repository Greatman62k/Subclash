import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type { ErrorBody } from '../../../shared/game';
import { resultsKey } from '../../core/hive';
import { readTakes } from '../../core/takes';
import { fail } from './common';

export const takes = new Hono();

takes.get('/takes', async (c) => {
  const { postId } = context;
  if (!postId) return c.json<ErrorBody>(fail('postId is missing from context'), 400);
  try {
    const username = await reddit.getCurrentUsername();
    if (!username || !(await redis.hGet(resultsKey(postId), username))) {
      return c.json<ErrorBody>(fail('Play the game first'), 403);
    }
    return c.json(await readTakes(postId));
  } catch (error) {
    console.error('takes failed', error);
    return c.json<ErrorBody>(fail('Could not load community takes'), 500);
  }
});
