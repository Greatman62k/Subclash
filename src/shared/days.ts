// SubClash: day numbering, editions and the daily countdown.

import { LAUNCH_DATE_UTC, POST_HOUR_UTC } from './constants';

/**
 * Returns the whole number of UTC calendar days elapsed since LAUNCH_DATE_UTC.
 * Day 0 is the launch date itself. Dates before launch return negative numbers.
 */
export const dayNumberFor = (date: Date): number => {
  const launchMs = Date.UTC(
    parseInt(LAUNCH_DATE_UTC.slice(0, 4), 10),
    parseInt(LAUNCH_DATE_UTC.slice(5, 7), 10) - 1,
    parseInt(LAUNCH_DATE_UTC.slice(8, 10), 10)
  );
  const dateMs = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  );
  return Math.round((dateMs - launchMs) / (1000 * 60 * 60 * 24));
};

/** The human-facing edition number: day 0 is "#1". */
export const editionFor = (day: number): number => Math.max(1, day + 1);

/** The game day an edition number stands for: the inverse of `editionFor`. */
export const dayForEdition = (edition: number): number => Math.max(0, edition - 1);

/** The UTC calendar date of an edition, e.g. edition 1 is LAUNCH_DATE_UTC. */
export const dateForEdition = (edition: number): Date =>
  new Date(
    Date.UTC(
      parseInt(LAUNCH_DATE_UTC.slice(0, 4), 10),
      parseInt(LAUNCH_DATE_UTC.slice(5, 7), 10) - 1,
      parseInt(LAUNCH_DATE_UTC.slice(8, 10), 10) + Math.max(1, edition) - 1
    )
  );

/** "Fri, Dec 4": the edition's date, in UTC so it matches the daily post. */
export const formatEditionDate = (edition: number): string =>
  dateForEdition(edition).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** The moment the next daily post goes up: the next POST_HOUR_UTC after `now`. */
export const nextClashAt = (now: Date): Date => {
  const next = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    POST_HOUR_UTC
  );
  return new Date(next > now.getTime() ? next : next + 24 * 60 * 60 * 1000);
};

/** Milliseconds until the next daily post, which goes up at POST_HOUR_UTC. */
export const msUntilNextClash = (now: Date): number =>
  nextClashAt(now).getTime() - now.getTime();

/** "5h 12m", "12m" or "under a minute". */
export const formatCountdown = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) {
    return 'under a minute';
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

/** A live countdown for the home card, with seconds as the final unit. */
export const formatCountdownSeconds = (ms: number): string => {
  const secondsLeft = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(secondsLeft / 3600);
  const m = Math.floor((secondsLeft % 3600) / 60);
  const s = secondsLeft % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
};

/**
 * The home card's line for a countdown to a fixed moment: seconds left, or once
 * the moment has passed, that the next clash is up. It never wraps to a new
 * 24-hour countdown, because the card on screen is still the old post.
 */
export const nextClashLine = (msLeft: number): string =>
  msLeft <= 0
    ? 'The next clash is live.'
    : `Next clash in ${formatCountdownSeconds(msLeft)}.`;

/**
 * Which day's post is the live one right now. A post goes up at POST_HOUR_UTC,
 * so before that hour yesterday's post is still the current one.
 */
export const gameDayFor = (now: Date): number =>
  dayNumberFor(new Date(now.getTime() - POST_HOUR_UTC * 60 * 60 * 1000));

/** The edition that is live at `now`: the latest post that has gone up. */
export const liveEditionAt = (now: Date): number => editionFor(gameDayFor(now));

/**
 * Whether a newer edition than this one is already live. An older post is read
 * relative to its own day ("yesterday", "today", the next clash), so its card
 * must not talk as if it were today's. Same rule the server uses to decide that
 * an old post cannot keep a streak alive.
 */
export const isSupersededEdition = (edition: number, now: Date): boolean =>
  edition < liveEditionAt(now);
