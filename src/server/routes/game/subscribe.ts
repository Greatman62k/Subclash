import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ErrorBody } from '../../../shared/game';
import { fail } from './common';

export const subscribe = new Hono();

/** Subscribing is a separate, optional user action; it never gates play. */
subscribe.post('/subscribe', async (c) => {
  if (!context.subredditName) {
    return c.json<ErrorBody>(fail('This subreddit is unavailable'), 400);
  }
  try {
    const username = await reddit.getCurrentUsername();
    if (!username) return c.json<ErrorBody>(fail('Log in to Reddit to subscribe'), 401);
    await reddit.subscribeToCurrentSubreddit();
    return c.json({ status: 'success' as const });
  } catch (error) {
    console.error('subscribe failed', error);
    return c.json<ErrorBody>(fail('Reddit could not subscribe you. You can still play without subscribing.'), 500);
  }
});
