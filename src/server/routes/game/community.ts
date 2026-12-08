import { Hono } from 'hono';
import { reddit } from '@devvit/web/server';
import type { CommunityCheck, ErrorBody } from '../../../shared/game';
import { allowCheck, checkCommunity, learnedCommunities } from '../../core/communities';
import { fail } from './common';

export const community = new Hono();

/** Can this one typed community fight? Used by the pitch form after the player pauses typing. */
community.get('/community', async (c) => {
  try {
    const username = await reddit.getCurrentUsername();
    if (!username) return c.json<ErrorBody>(fail('Log in to Reddit to pitch a battle'), 401);
    if (!(await allowCheck(username))) {
      return c.json<ErrorBody>(fail('Slow down a moment, then try again.'), 429);
    }
    const result = await checkCommunity(c.req.query('name') ?? '');
    if (!result) return c.json<ErrorBody>(fail('That is not a subreddit name.'), 400);
    // Reddit could not be asked. The form treats any failure as "no answer" and
    // lets the pitch through, so this one is never shown as "not found".
    if (result === 'unavailable') return c.json<ErrorBody>(fail('Could not check that community right now.'), 503);
    return c.json<CommunityCheck>(result);
  } catch (error) {
    console.error('community check failed', error);
    return c.json<ErrorBody>(fail('Could not check that community.'), 500);
  }
});

/** Communities other players have pitched successfully, for the suggestion chips. */
community.get('/communities', async (c) => c.json<string[]>(await learnedCommunities()));
