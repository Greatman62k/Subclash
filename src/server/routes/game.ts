import { Hono } from 'hono';
import { chart } from './game/chart';
import { comment } from './game/comment';
import { community } from './game/community';
import { pitch } from './game/pitch';
import { play } from './game/play';
import { live } from './game/live';
import { state } from './game/state';
import { subscribe } from './game/subscribe';
import { summary } from './game/summary';
import { takes } from './game/takes';

// The game API, mounted at /api/game. Each endpoint lives in ./game/; shared
// helpers are in common.ts, stored-play.ts, results.ts and build-state.ts.
export const game = new Hono();

game.route('/', summary);
game.route('/', takes);
game.route('/', state);
game.route('/', live);
game.route('/', play);
game.route('/', comment);
game.route('/', chart);
game.route('/', subscribe);
game.route('/', pitch);
game.route('/', community);
