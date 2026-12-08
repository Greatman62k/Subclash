import { reddit } from '@devvit/web/server';
import { T1, T3 } from '@devvit/shared-types/tid.js';

/**
 * Post a comment as the player and return its Reddit id, or report that it could not. Until Reddit approves an app
 * for user actions, a `runAs: 'USER'` comment is posted from the app's own
 * account for everyone except the app owner. The UI previews the exact comment and explains playtest attribution. If the
 * author is not the player, the comment is removed and the caller falls back
 * to letting the player post it themselves.
 */
export const commentAsPlayer = async (
  postId: string,
  text: string,
  username: string
): Promise<string | null> => {
  const comment = await reddit.submitComment({
    id: postId.startsWith('t1_') ? T1(postId) : T3(postId),
    text,
    runAs: 'USER',
  });
  if (comment.authorName.toLowerCase() === username.toLowerCase()) {
    return comment.id;
  }
  try {
    await comment.delete();
  } catch (error) {
    console.error('could not remove a comment posted as the app', error);
  }
  return null;
};
