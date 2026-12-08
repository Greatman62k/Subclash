import { Hono } from 'hono';
import { telemetry } from '@devvit/analytics/server/reddit';
import { TELEMETRY_UNSPECIFIED_RECEIPT } from '@devvit/analytics/shared/reddit';
import { parseEndEvent, parseProgressEvent } from '../telemetry-utils';

/**
 * Devvit Journeys endpoints. The SDK's browser client posts to
 * /api/telemetry/journey/*, and its bundled router is Express-only, so these
 * routes do the same job for Hono and forward to Reddit's telemetry client.
 * Only the events SubClash sends are served: start, progress, end, app-ready.
 *
 * Events are best effort. Reddit drops them until the app is approved and in
 * playtest (the receipt says so), and the client ignores failures, so nothing
 * here may ever affect gameplay.
 */
export const telemetryRoutes = new Hono();

const invalid = (error: string) => ({
  error,
  receipt: { status: 'JOURNEY_RECEIPT_INVALID' as const, message: 'Invalid: Event payload was not recorded.' },
});

const failed = (error: unknown) => {
  console.error('Telemetry error:', error instanceof Error ? error.message : 'unknown');
  return { error: 'Internal server error', receipt: TELEMETRY_UNSPECIFIED_RECEIPT };
};

const readJson = async (req: Request): Promise<unknown> => {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
};

telemetryRoutes.post('/journey/app-ready', async (c) => {
  try {
    return c.json(await telemetry.appReady());
  } catch (error) {
    return c.json(failed(error), 500);
  }
});

telemetryRoutes.post('/journey/start', async (c) => {
  try {
    const started = await telemetry.startJourney();
    if (!started.journeyId) return c.json(failed(new Error('journey id missing')), 500);
    return c.json(started);
  } catch (error) {
    return c.json(failed(error), 500);
  }
});

telemetryRoutes.post('/journey/progress', async (c) => {
  const parsed = parseProgressEvent(await readJson(c.req.raw));
  if ('error' in parsed) return c.json(invalid(parsed.error), 400);
  try {
    return c.json(await telemetry.journeyProgress(parsed.value));
  } catch (error) {
    return c.json(failed(error), 500);
  }
});

telemetryRoutes.post('/journey/end', async (c) => {
  const parsed = parseEndEvent(await readJson(c.req.raw));
  if ('error' in parsed) return c.json(invalid(parsed.error), 400);
  try {
    return c.json(await telemetry.endJourney(parsed.value));
  } catch (error) {
    return c.json(failed(error), 500);
  }
});
