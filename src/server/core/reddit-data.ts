// Everything under ./reddit-data talks to the Reddit API. Nothing in it throws:
// a community that can't be read just isn't a valid fighter.
//
//   fighter.ts      read one community (stats, top post, icon)
//   battle.ts       turn a matchup into a battle with real numbers
//   trending.ts     discover a front-page face-off
//   build.ts        assemble a day's battles
//   check-pitch.ts  validate a player's pitch

export { resolvePairing, resolveRankedPitch } from './reddit-data/battle';
export { buildBattles } from './reddit-data/build';
export { checkPitch } from './reddit-data/check-pitch';
export type { Fighter } from './reddit-data/fighter';
export { loadFighter } from './reddit-data/fighter';
export { discoverTrending } from './reddit-data/trending';
