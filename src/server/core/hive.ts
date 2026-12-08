// The per-edition store: Redis keys, post metadata, battle snapshots, the crowd
// aggregate and plays. Each concern lives in ./hive/; this file is the public
// surface the rest of the server imports.

export {
  POST_DATA_TTL_SECONDS,
  TEST_POST_TTL_SECONDS,
  USER_DATA_TTL_SECONDS,
  ANNOUNCED_KEY,
  RECAP_PENDING_KEY,
  aggKey,
  appCreatedPostKey,
  battlesKey,
  bestKey,
  chartCountsKey,
  chartVotersKey,
  closedKey,
  dailyCreationKey,
  dayKey,
  finalizeCursorKey,
  finalizedKey,
  finalizedUsersKey,
  pitchAttemptKey,
  pitchAuthorKey,
  pitchCommentDeletedKey,
  pitchCommentTargetKey,
  pitchSourceCommentKey,
  pitchSourcePostKey,
  pitchTargetsKey,
  postDeletedKey,
  postForDayKey,
  promptCommentKey,
  promptSuppressedKey,
  resultsKey,
  scoreDistKey,
  seedLockKey,
  streakKey,
  takesGenerationKey,
  takesKey,
  takesRefreshKey,
  testPostKey,
  testStreakKey,
  userCommentRefKey,
  userCommentsKey,
  warRecordedKey,
  commentedKey,
  pitchedKey,
  interactionGuardKey,
} from './hive/keys';
export {
  expirePostData,
  getDay,
  isAppOwnedPost,
  isClosedOn,
  isPostClosed,
  isPostId,
  isTestPost,
  purgeAppPostData,
  suppressPromptCreation,
} from './hive/post-meta';
export { readBattles, readResultBattles } from './hive/battles';
export type { Agg, BattleAgg } from './hive/aggregate';
export { crowdFor, ensureAggregateMigrated, isAggregateCurrent, readAgg, readAggSeen, readMigratedAgg } from './hive/aggregate';
export type { CommitPlay, CommitPlayResult } from './hive/play';
export { commitPlay } from './hive/play';
export type { Previous } from './hive/previous';
export { loadPrevious } from './hive/previous';
export { recapFrom } from './hive/recap';
