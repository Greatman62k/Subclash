import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type { ErrorBody, LiveState } from '../../../shared/game';
import { chartSubject, isCell } from '../../../shared/chart';
import { gameDayFor } from '../../../shared/game';
import { publicBattle } from '../../content';
import { readChartCounts } from '../../core/chart';
import { together } from '../../core/together';
import {
  chartVotersKey,
  closedKey,
  getDay,
  isClosedOn,
  isAggregateCurrent,
  postDeletedKey,
  readAggSeen,
  readResultBattles,
  resultsKey,
} from '../../core/hive';
import { logDuration } from '../../core/telemetry';
import { BattlesUnavailableError } from '../../core/seed';
import { resultFor } from './results';
import { LOGGED_OUT_NAME, fail } from './common';
import { parseStored } from './stored-play';

export const live = new Hono();

/**
 * Refresh only the pieces that can change while a player is looking at a live
 * result: the crowd's player total, their provisional score, and (only after
 * they have placed) the alignment-chart counts. It intentionally does not
 * rebuild the full GameState.
 */
live.get('/live', async (c) => {
  const startedAt = performance.now();
  const { postId } = context;
  if (!postId) return c.json<ErrorBody>(fail('postId is missing from context'), 400);

  try {
    const username = (await reddit.getCurrentUsername()) ?? LOGGED_OUT_NAME;
    // Chart refresh is opt-in: the client asks for it only after this player
    // has placed. The server still verifies the per-user marker before exposing
    // aggregate votes, so a query parameter alone cannot reveal the chart.
    const wantsChart = c.req.query('chart') === '1';
    // These facts are independent. The aggregate version is read in this
    // round so the counts can be read beside the viewer's chart, in round two.
    const [deleted, battles, day, closedMarker, stored, aggregateCurrent, chartVote] = await together([
      () => redis.get(postDeletedKey(postId)),
      () => readResultBattles(postId),
      () => getDay(postId),
      () => redis.get(closedKey(postId)),
      () => redis.hGet(resultsKey(postId), username).then(parseStored),
      () => isAggregateCurrent(postId),
      () => wantsChart ? redis.hGet(chartVotersKey(postId), username) : Promise.resolve(undefined),
    ]);

    if (deleted) throw new BattlesUnavailableError(postId, true);
    if (day === null) throw new Error(`Missing edition day for ${postId}`);
    if (battles.length === 0) throw new BattlesUnavailableError(postId, day !== gameDayFor(new Date()));

    const closed = isClosedOn(day, closedMarker);
    // The caller only needs the closed bit to hand off to the full state. Do
    // not spend another round reading an aggregate that can no longer change.
    if (closed) {
      logDuration('game.live', startedAt, { closed: true, played: stored !== null, chart: false });
      return c.json<LiveState>({ postId, closed: true });
    }

    const parsedChartVote = chartVote === undefined || chartVote === null ? Number.NaN : Number(chartVote);
    const hasChartVote = stored !== null && chartSubject(day, battles.map(publicBattle)) !== null &&
      isCell(parsedChartVote) && String(parsedChartVote) === chartVote;

    const [agg, chartCounts] = await together([
      () => readAggSeen(postId, aggregateCurrent),
      () => hasChartVote ? readChartCounts(postId) : Promise.resolve(null),
    ]);

    const reply: LiveState = {
      postId,
      closed: false,
      players: agg.players,
      mine: stored ? resultFor(battles, agg, stored, day) : null,
      chartCounts,
    };
    logDuration('game.live', startedAt, { closed: false, played: stored !== null, chart: chartCounts !== null });
    return c.json<LiveState>(reply);
  } catch (error) {
    console.error('live state failed', error);
    if (error instanceof BattlesUnavailableError) {
      return c.json<ErrorBody>(fail(
        error.archived
          ? 'This archived edition has no saved battle snapshot, so its original results cannot be reconstructed safely.'
          : "Today's clash is still warming up. Give it a few seconds and try again."
      ), 503);
    }
    return c.json<ErrorBody>(fail("Could not refresh today's clash"), 500);
  }
});
