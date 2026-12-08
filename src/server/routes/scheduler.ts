import { Hono } from 'hono';
import { createPost } from '../core/post';
import { announceRecap } from '../core/announce';

export const scheduler = new Hono();

scheduler.post('/daily-post', async (c) => {
  try {
    const post = await createPost();
    if (!post) {
      // Already created for today; idempotent success.
      return c.json(
        { status: 'success', message: 'daily post already exists' },
        200
      );
    }
    return c.json(
      { status: 'success', message: `created post ${post.id}` },
      200
    );
  } catch (error) {
    console.error('daily-post scheduler failed', error);
    return c.json({ status: 'error', message: String(error) }, 500);
  }
});

scheduler.post('/announce-recap', async (c) => {
  try {
    const announced = await announceRecap();
    if (!announced) {
      return c.json(
        { status: 'success', message: 'nothing to announce or already done' },
        200
      );
    }
    return c.json({ status: 'success', message: 'recap announced' }, 200);
  } catch (error) {
    console.error('announce-recap scheduler failed', error);
    return c.json({ status: 'error', message: String(error) }, 500);
  }
});
