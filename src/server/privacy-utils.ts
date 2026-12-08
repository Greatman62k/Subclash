type UnknownRecord = Record<string, unknown>;

const record = (value: unknown): UnknownRecord | null =>
  typeof value === 'object' && value !== null ? value as UnknownRecord : null;

const thingId = (value: unknown, prefix: 't1_' | 't3_'): string | null =>
  typeof value === 'string' && value.startsWith(prefix) && /^[a-z0-9]+$/i.test(value.slice(3))
    ? value
    : null;

/** PostDelete uses top-level postId; AutoModeratorFilterPost carries post.id. */
export const postIdFromRemovalEvent = (payload: unknown): string | null => {
  const root = record(payload);
  if (!root) return null;
  const post = record(root['post']);
  return thingId(root['postId'], 't3_') ?? thingId(post?.['id'], 't3_') ?? thingId(post?.['postId'], 't3_');
};

/** CommentDelete has commentId/postId; AutoModeratorFilterComment nests a CommentV2. */
export const commentRemovalFromEvent = (payload: unknown): { commentId: string; postId: string } | null => {
  const root = record(payload);
  if (!root) return null;
  const comment = record(root['comment']);
  const commentId = thingId(root['commentId'], 't1_') ?? thingId(comment?.['id'], 't1_');
  const postId = thingId(root['postId'], 't3_') ?? thingId(comment?.['postId'], 't3_');
  return commentId && postId ? { commentId, postId } : null;
};

/** Extract unique, valid Reddit post fullnames from the ID-only pitch index. */
export const derivedPostIdsFromIndex = (index: Record<string, string>): string[] =>
  [...new Set(Object.values(index).filter((id) => thingId(id, 't3_') !== null))];

/**
 * Per-player Redis keys that belong to one edition and are safe to delete with
 * it. Lifetime keys (all-time bests, the cross-edition streak) are deliberately
 * not returned: one deleted edition, including a moderator test post or a
 * cascade from a deleted pitch, must never erase them.
 */
export const editionUserKeys = (
  postId: string,
  usernames: string[],
  testStreakKey: (postId: string, username: string) => string
): string[] => usernames.map((username) => testStreakKey(postId, username));
