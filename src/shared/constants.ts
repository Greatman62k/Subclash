// SubClash: app-wide constants (scoring weights, timing, policy links).

/** The public name of the app. Change it here (and in devvit.json) to rename. */
export const APP_NAME = 'SubClash';

/** Names used before a rename; still recognised when matching our own old posts/comments. */
export const LEGACY_APP_NAMES: readonly string[] = ['ReddiClash'];

export const NAME_ALTERNATION = [APP_NAME, ...LEGACY_APP_NAMES].join('|');

export const BATTLES_PER_DAY = 3;

export const CALL_POINTS = 40;

export const CROWD_POINTS = 60;

export const POINTS_PER_BATTLE = CALL_POINTS + CROWD_POINTS;

/** A day's top score before the Showdown: every battle worth POINTS_PER_BATTLE. */
export const MAX_TOTAL = BATTLES_PER_DAY * POINTS_PER_BATTLE;

/**
 * The Showdown: from this game day on, the last battle of the day is worth
 * SHOWDOWN_MULTIPLIER times as much. Earlier editions keep their old scoring,
 * because scores are worked out from the stored picks every time they are read
 * and a rule change must not rewrite a day that has already been played.
 * Day 0 is LAUNCH_DATE_UTC, so day 4 is the post that goes up on 2026-12-08.
 * Set it to a day that has not been posted yet when this ships.
 */
export const SHOWDOWN_FROM_DAY = 4;

export const SHOWDOWN_MULTIPLIER = 2;

/** The most any day can ever score, so a stored total is clamped to something sane. */
export const MAX_TOTAL_EVER =
  (BATTLES_PER_DAY - 1) * POINTS_PER_BATTLE + SHOWDOWN_MULTIPLIER * POINTS_PER_BATTLE;

/**
 * Each battle starts with this many "virtual votes" at the curator's estimate
 * of the crowd split, so the crowd means something before many people play.
 * The seed fades out as real players arrive and is gone at EARLY_READ_PLAYERS,
 * so a busy day is graded on real votes only.
 */
export const SEED_WEIGHT = 3;

/**
 * Below this many real players the crowd split is mostly the curator's seed,
 * so the reveal labels it an early read instead of presenting it as the crowd.
 */
export const EARLY_READ_PLAYERS = 10;

/**
 * UTC hour the daily post goes up. The scheduler runs every 15 minutes (devvit.json) and the first
 * run at or after this hour makes the day's post, so this is the only place the hour is set.
 */
export const POST_HOUR_UTC = 14;

/** A battle needs this many real players before we call its split. */
export const MIN_PLAYERS_FOR_RECAP = 3;

/** The crowd guess is worth 0 once it is this many percentage points off. */
export const CROWD_TOLERANCE = 50;

/**
 * Your Reddit username, without "u/". When set, the start screen credits the
 * game to you. Leave it empty to show no developer credit.
 */
export const CREATOR_USERNAME = 'Low_Iron_1608';

/**
 * Public https links to the privacy policy and terms (docs/PRIVACY.md and
 * docs/TERMS.md once they are online). The in-app links only appear when set.
 */
export const PRIVACY_URL = 'https://github.com/Greatman62k/Subclash/blob/main/docs/PRIVACY.md';

export const TERMS_URL = 'https://github.com/Greatman62k/Subclash/blob/main/docs/TERMS.md';

export type PolicyLink = { label: string; url: string };

/** The policy links to show: only well-formed https URLs, never an empty or broken link. */
export const policyLinks = (
  privacyUrl: string = PRIVACY_URL,
  termsUrl: string = TERMS_URL
): PolicyLink[] =>
  [
    { label: 'Privacy', url: privacyUrl },
    { label: 'Terms', url: termsUrl },
  ].filter((link) => /^https:\/\/[^\s]+$/.test(link.url));

/** UTC date string for the first day of the game (day 0). Format: YYYY-MM-DD. */
export const LAUNCH_DATE_UTC = '2026-12-04';
