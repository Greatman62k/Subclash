import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ErrorBody, GameState } from '../../../shared/game';
import { BattlesUnavailableError } from '../../core/seed';
import { buildState } from './build-state';
import { LOGGED_OUT_NAME, fail } from './common';

export const state = new Hono();

state.get('/state', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorBody>(fail('postId is missing from context'), 400);
  }
  try {
    const username = (await reddit.getCurrentUsername()) ?? LOGGED_OUT_NAME;
    return c.json<GameState>(await buildState(postId, username));
  } catch (error) {
    console.error('state failed', error);
    if (error instanceof BattlesUnavailableError) {
      return c.json<ErrorBody>(
        fail(
          error.archived
            ? 'This archived edition has no saved battle snapshot, so its original results cannot be reconstructed safely.'
            : "Today's clash is still warming up. Give it a few seconds and try again."
        ),
        503
      );
    }
    return c.json<ErrorBody>(fail("Could not load today's clash"), 500);
  }
});
