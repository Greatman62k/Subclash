import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type { ErrorBody } from '../../../shared/game';
import { editionFor, ownPitchIndex } from '../../../shared/game';
import { publicBattle } from '../../content';
import { readXp } from '../../core/bests';
import { loadEdition } from '../../core/edition';
import { loadPrevious, recapFrom, resultsKey } from '../../core/hive';
import { BattlesUnavailableError } from '../../core/seed';
import { logDuration } from '../../core/telemetry';
import { together } from '../../core/together';
import { LOGGED_OUT_NAME, fail } from './common';
import { resultFor } from './results';
import { parseStored, readStreak } from './stored-play';
import type { StoredPlay } from './stored-play';
import { yesterdayStanding } from './yesterday';

export const summary = new Hono();

/**
 * Whether to tell this visitor how yesterday's finished day stood: a reason to
 * come back, for someone who has not played today. Not for a closed day (the
 * result is the news then), a test edition (no lifetime records) or a
 * logged-out visitor (none to show). One rule for the load and for the answer.
 */
const wantsStanding = (played: StoredPlay | null, edition: { closed: boolean; test: boolean }, loggedOut: boolean): boolean =>
  played === null && !edition.closed && !edition.test && !loggedOut;

summary.get('/summary', async (c) => {
  const startedAt = performance.now();
  const { postId } = context;
  if (!postId) return c.json<ErrorBody>(fail('postId is missing from context'), 400);
  try {
    const username = (await reddit.getCurrentUsername()) ?? LOGGED_OUT_NAME;
    const loggedOut = username === LOGGED_OUT_NAME;
    // Two rounds (see core/edition.ts).
    const { edition, early: stored, next } = await loadEdition(postId, {
      early: async () => parseStored(await redis.hGet(resultsKey(postId), username)),
      next: ({ day, test, closed }, played) => {
        // A test edition never touches lifetime records, and a logged-out visitor has none.
        const noXp = test || loggedOut;
        return together([
          () => readStreak(username, day, test ? postId : undefined),
          // Yesterday's edition, once, for both the teaser and (for someone who has not played
          // today, a reason to come back) how their finished day stood: it is loaded with their
          // own play and the score counts when the standing is wanted.
          () => loadPrevious(day, wantsStanding(played, { closed, test }, loggedOut) ? username : undefined),
          () => (noXp ? null : readXp(postId, username)),
        ]);
      },
    });
    const { battles, day, closed, agg } = edition;
    const [streak, previous, xp] = next;
    const last = recapFrom(previous);
    const yesterday = wantsStanding(stored, edition, loggedOut) ? yesterdayStanding(previous, day) : null;
    const pitchIndex = ownPitchIndex(battles, username);
    logDuration('game.summary', startedAt, { closed, played: stored !== null });
    return c.json({
      postId, closed, dayNumber: editionFor(day),
      battles: battles.map(publicBattle), players: agg.players,
      mine: stored ? resultFor(battles, agg, stored, day) : null,
      subreddit: context.subredditName ?? '', last, streak, xp, yesterday,
      yourPitch: pitchIndex >= 0 ? pitchIndex : null,
    });
  } catch (error) {
    console.error('summary failed', error);
    if (error instanceof BattlesUnavailableError) {
      return c.json<ErrorBody>(fail(error.archived
        ? 'This archived edition has no saved battle snapshot.'
        : "Today's clash is still warming up. Give it a few seconds and try again."), 503);
    }
    return c.json<ErrorBody>(fail("Could not load today's clash"), 500);
  }
});
