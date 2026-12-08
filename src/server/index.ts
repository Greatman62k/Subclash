import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { game } from './routes/game';
import { menu } from './routes/menu';
import { scheduler } from './routes/scheduler';
import { telemetryRoutes } from './routes/telemetry';
import { triggers } from './routes/triggers';

const app = new Hono();
const internal = new Hono();

internal.route('/menu', menu);
internal.route('/triggers', triggers);
internal.route('/scheduler', scheduler);

app.route('/api/game', game);
app.route('/api/telemetry', telemetryRoutes);
app.route('/internal', internal);

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
