/** Claim states written by the retry-safe one-time interaction ledger. */
export const INTERACTION_DONE = 'done:v2';
export const INTERACTION_LEASE_MS = 3 * 60 * 1000;

/** Bind a completed one-time action to the exact Reddit comment it created. */
export const interactionCompletionValue = (commentId?: string): string =>
  commentId ? `done:v3:${commentId}` : INTERACTION_DONE;

/**
 * A deletion may release a marker only when it belongs to that exact comment.
 * Legacy markers can be released while their matching comment reference exists.
 * A pending lease belongs to the comment only when it predates the stored
 * comment reference (the lease is created before Reddit accepts the comment).
 */
export const isCompletionForComment = (
  marker: string | undefined,
  commentId: string,
  commentPostedAt: number,
): boolean => {
  if (marker === `done:v3:${commentId}` || marker === INTERACTION_DONE || marker === 'done') return true;
  if (!marker?.startsWith('pending:')) return false;
  const claimedAt = Number(marker.split(':')[1]);
  return Number.isFinite(claimedAt) && claimedAt <= commentPostedAt;
};

/**
 * The old version wrote `1` before submitting the Reddit comment. Treat that
 * marker as recoverable so callers can inspect Reddit before deciding whether
 * the side effect already happened.
 */
export const isStaleInteractionClaim = (value: string | undefined, now = Date.now()): boolean => {
  if (value === '1') return true;
  if (!value?.startsWith('pending:')) return false;
  const timestamp = Number(value.split(':')[1]);
  return Number.isFinite(timestamp) && now - timestamp >= INTERACTION_LEASE_MS;
};

export const isCompletedInteractionClaim = (value: string | undefined): boolean =>
  value === INTERACTION_DONE || value === 'done' || value?.startsWith('done:v3:') === true;

/** The Reddit comment id a completed one-time action is bound to, or null for a legacy marker with none. */
export const commentIdFromMarker = (value: string | undefined): string | null => {
  const prefix = 'done:v3:';
  if (!value?.startsWith(prefix)) return null;
  const id = value.slice(prefix.length);
  return id === '' ? null : id;
};
