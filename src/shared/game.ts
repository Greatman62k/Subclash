// SubClash: shared types and pure game logic. No server secrets in here.
//
// This file is a barrel: the code lives in the modules below, and everything
// that used to be exported from here still is.
//
// Each daily post is a set of battles between two REAL subreddits. For every
// battle a player (1) calls the winner on a stat pulled live from the Reddit
// API when the post was created, and (2) guesses how the crowd will split.

export type { PolicyLink } from './constants';
export { APP_NAME, LEGACY_APP_NAMES, BATTLES_PER_DAY, CALL_POINTS, CROWD_POINTS, POINTS_PER_BATTLE, MAX_TOTAL, MAX_TOTAL_EVER, SHOWDOWN_FROM_DAY, SHOWDOWN_MULTIPLIER, SEED_WEIGHT, EARLY_READ_PLAYERS, POST_HOUR_UTC, MIN_PLAYERS_FOR_RECAP, CROWD_TOLERANCE, CREATOR_USERNAME, PRIVACY_URL, TERMS_URL, policyLinks, LAUNCH_DATE_UTC } from './constants';
export type { Metric, MetricId, StatId, Window, Direction, Judge, Side, BattleKind, Battle, PostRef, Pick, BattleResult, MyResult, LastRecap, WarEntry, Take, BestKind, Bests, StreakInfo, XpState, BattleOutcome, StandingBeat, YesterdayStanding, PitchStatus, PitchStats, GameState, SplashState, ChartRequest, PlayRequest, CommentRequest, PitchRequest, CommunityCheck, CommunityReason, ErrorBody, LiveState, Pitch, VerdictTone, Verdict, NearMiss, DayTitleId, DayTitle } from './types';
export { METRICS, METRIC_INFO, BATTLE_KINDS, formatStat, formatPair, nameOf, isLegacyMetric, questionOf, headlineOf, unitOf, infoFor, parseMetricId, metricIdFor, canonicalMetricId, windowOfMetric, needsPosts, describeJudge, parseJudgeLabel, statValue, winnerFor, STAT_OPTIONS, WINDOW_OPTIONS, DIRECTION_OPTIONS, MIN_POSTS_FOR_FEWER } from './metrics';
export type { PostStat, StatInput } from './metrics';
export { dayNumberFor, editionFor, dayForEdition, dateForEdition, formatEditionDate, msUntilNextClash, nextClashAt, formatCountdown, formatCountdownSeconds, nextClashLine, gameDayFor, liveEditionAt, isSupersededEdition } from './days';
export { isEarlyRead, earlyNote, hasShowdown, battleWeight, maxPointsFor, maxTotalFor, scoreBattle, clampPercent, winnerOf, winnerOfBattle, scoreCall, scoreCrowd, seedWeight, crowdPercent, crowdPercentExcludingPick, streakAfterPlay, closestSplit, isUpset } from './scoring';
export { cleanSubName, cleanPitch, checkPitchInput, formatPitch, parsePitch, ownPitchIndex } from './pitch';
export type { PitchInputCheck } from './pitch';
export { WORD_MIN, WORD_MAX, MODERATOR_BANNED_MAX, countWord, checkWord, parseBannedList, parseAllowedList, wordProblemText } from './words';
export type { BannedList, WordProblem } from './words';
export { SUGGESTED_COMMUNITIES, suggestCommunities, communityReasonText } from './communities';
export { lastFightLine, crowdTeaseLine, TAKE_MAX, TAKE_MIN, cleanTake, RESULT_MARK, TAKES_SHOWN, extractTake, shareText, roundLine, titlesLine, cardText } from './share';
export { RANK_NAMES, MAX_LEVEL, PERFECT_DAY_XP, STREAK_XP_PER_DAY, STREAK_XP_DAYS, PITCH_PICKED_XP, PITCH_MASTER_PICKS, PITCH_MASTER_NAME, MAX_STORED_XP, cleanXp, isPitchMaster, xpForDay, xpToReach, rankName, rankFor } from './rank';
export type { Rank } from './rank';
export { BULLSEYE_MISS, NEAR_BULLSEYE_WINDOW, COIN_FLIP_BAND, readMiss, verdictFor, nearMissFor, EMPTY_BESTS, WHISPERER_BULLSEYES, chaseLine, isPerfectDay, titlesFor, applyBests, streakInfoFor } from './verdicts';
export { MIN_PLAYERS_FOR_BEAT, beatFromCounts } from './standing';
