import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, reddit } from '@devvit/web/server';
import { createPost } from '../core/post';
import { currentStatsDate, readStats } from '../core/stats';

export const menu = new Hono();

/** Menu visibility is UX only; verify the caller against Reddit on the server too. */
const callerIsModerator = async (): Promise<boolean> => {
  const [username, subredditName] = await Promise.all([
    reddit.getCurrentUsername(),
    Promise.resolve(context.subredditName),
  ]);
  if (!username || !subredditName) return false;
  const user = await reddit.getUserByUsername(username);
  if (!user) return false;
  const permissions = await user.getModPermissionsForSubreddit(subredditName);
  return Array.isArray(permissions) && permissions.length > 0;
};

menu.post('/post-create', async (c) => {
  try {
    if (!(await callerIsModerator())) {
      return c.json<UiResponse>({ showToast: 'Moderator access required' }, 403);
    }
    // Mod test post: skip the daily claim so extra posts don't block today's
    // scheduled post.
    const post = await createPost(true);
    if (!post) {
      return c.json<UiResponse>(
        {
          showToast: 'Could not create test post',
        },
        400
      );
    }

    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error('Error creating post', error);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to create post',
      },
      400
    );
  }
});

menu.post('/show-stats', async (c) => {
  try {
    if (!(await callerIsModerator())) {
      return c.json<UiResponse>({ showToast: 'Moderator access required' }, 403);
    }
    const stats = await readStats(currentStatsDate());
    const message = `Today: ${stats.plays} plays, ${stats.comments} shared results, ${stats.pitches} pitches`;
    return c.json<UiResponse>({ showToast: message }, 200);
  } catch (error) {
    console.error('show-stats failed', error);
    return c.json<UiResponse>({ showToast: 'Could not read stats' }, 500);
  }
});
