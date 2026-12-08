// Redis key names and retention windows for one edition (a daily post).

export const aggKey = (postId: string): string => `h:${postId}:agg`;
export const aggVersionKey = (postId: string): string => `h:${postId}:agg-version`;
/** How many players finished the day on each total: one count per score, no names. */
export const scoreDistKey = (postId: string): string => `h:${postId}:score-dist`;
export const resultsKey = (postId: string): string => `h:${postId}:plays`;
/** The crowd chart's vote count per square, and the hash of who has placed (the voters). */
export const chartCountsKey = (postId: string): string => `h:${postId}:chart`;
export const chartVotersKey = (postId: string): string => `h:${postId}:charted`;
export const battlesKey = (postId: string): string => `h:${postId}:battles`;
export const dayKey = (postId: string): string => `post:${postId}:day`;
export const postForDayKey = (day: number): string => `day:${day}:post`;
export const promptCommentKey = (postId: string): string => `post:${postId}:prompt`;
export const promptSuppressedKey = (postId: string): string => `post:${postId}:prompt-suppressed`;
export const appCreatedPostKey = (postId: string): string => `post:${postId}:app`;
export const postDeletedKey = (postId: string): string => `post:${postId}:deleted`;
export const pitchAuthorKey = (postId: string): string => `post:${postId}:pitch-author`;
export const pitchSourceCommentKey = (postId: string): string => `post:${postId}:pitch-source-comment`;
export const pitchSourcePostKey = (postId: string): string => `post:${postId}:pitch-source-post`;
export const pitchTargetsKey = (sourcePostId: string): string => `post:${sourcePostId}:pitch-targets`;
/** Once-only markers for a player's pitch counters, so a retried build or request never counts twice. Holds usernames, so it keeps the user-data lifetime. */
export const pitchCreditsKey = (postId: string): string => `post:${postId}:pitch-credits`;
export const pitchCommentTargetKey = (commentId: string): string => `pitch-comment:${commentId}`;
export const pitchCommentDeletedKey = (commentId: string): string => `pitch-comment:${commentId}:deleted`;
export const userCommentsKey = (postId: string): string => `post:${postId}:user-comments`;
export const userCommentRefKey = (commentId: string): string => `user-comment:${commentId}:ref`;
export const testPostKey = (postId: string): string => `post:${postId}:test`;
export const testStreakKey = (postId: string, username: string): string =>
  `test:post:${postId}:user:${username}:streak`;
export const finalizedKey = (postId: string): string => `post:${postId}:finalized`;
export const finalizedUsersKey = (postId: string): string => `post:${postId}:finalized-users`;
/** Where a finalization that ran out of time left off: the `hScan` cursor of the plays hash to continue from. */
export const finalizeCursorKey = (postId: string): string => `post:${postId}:finalize-cursor`;
export const closedKey = (postId: string): string => `post:${postId}:closed`;
/** Per-player one-time markers: one hash per edition, one field per player. */
export const commentedKey = (postId: string): string => `h:${postId}:commented`;
export const pitchedKey = (postId: string): string => `h:${postId}:pitched`;
/**
 * A sentinel key for one player's marker in `markerKey`. Every change to an
 * existing marker (finish, release, reclaim, forget) writes it, and those
 * transactions WATCH it instead of the shared marker hash, so two players never
 * abort each other and only two changes to the same player's marker collide.
 */
export const interactionGuardKey = (markerKey: string, username: string): string =>
  `${markerKey}:guard:${username}`;
/** The cached top-of-thread takes, the generation that keeps an older refresh from repopulating them, and the refresh lock. */
export const takesKey = (postId: string): string => `takes:${postId}`;
export const takesGenerationKey = (postId: string): string => `takes-generation:${postId}`;
export const takesRefreshKey = (postId: string): string => `takes-refresh:${postId}`;
/** Held while one request seeds a post's battles from Reddit. */
export const seedLockKey = (postId: string): string => `post:${postId}:seeding`;
/** Set once a post's results have been added to the all-time war (or to 'deleted'). */
export const warRecordedKey = (postId: string): string => `post:${postId}:war-recorded`;
/** One day's post-creation state, so a day gets exactly one live post. */
export const dailyCreationKey = (day: number): string => `daily:${day}:creation`;
/** Rate limit on one player's pitch validation against Reddit. */
export const pitchAttemptKey = (postId: string, username: string): string =>
  `pitch-attempt:${postId}:${username.toLowerCase()}`;
/** A player's all-time bests and their cross-edition streak: they outlive any one post. */
export const bestKey = (username: string): string => `user:${username}:best`;
export const streakKey = (username: string): string => `user:${username}:streak`;
/** The queue of editions waiting for a recap (by day) and the status of each announced post. */
export const RECAP_PENDING_KEY = 'recap:pending';
export const ANNOUNCED_KEY = 'announced';

/** Anonymous edition snapshots and aggregates are retained for six months. */
export const POST_DATA_TTL_SECONDS = 60 * 60 * 24 * 180;
/** User-linked records follow Reddit's recommended 30-day retention window. */
export const USER_DATA_TTL_SECONDS = 60 * 60 * 24 * 30;
/** Moderator test posts are disposable and expire after one month. */
export const TEST_POST_TTL_SECONDS = 60 * 60 * 24 * 30;
