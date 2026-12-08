import { BATTLES_PER_DAY, windowOfMetric } from '../../../shared/game';
import type { Window } from '../../../shared/game';
import type { BattleDef, CommunityPitch, Pairing } from '../../content';
import { candidatesFor } from '../../content';
import { MAX_BLOWOUTS, easiestFirst, isBlowout } from '../../pairing';
import { logDuration } from '../telemetry';
import { resolvePairing, resolveRankedPitch } from './battle';
import { loadFighter, loadIcon } from './fighter';
import type { Fighter } from './fighter';
import { TRENDING_POOL, discoverTrending } from './trending';
import type { FrontPageReader } from './trending';

/** Hard budget for distinct community snapshots in one daily build. */
export const MAX_FIGHTERS_PER_BUILD = 30;
/**
 * The part of that budget only the front-page face-off may spend. It is read
 * after the rivalries, so without a reserve a run of failed rivalries could use
 * all 30 first and the face-off would silently find nobody to read.
 */
export const TRENDING_RESERVE = TRENDING_POOL;
/** What the pitch and the curated rivalries share. */
export const MAIN_FIGHTER_BUDGET = MAX_FIGHTERS_PER_BUILD - TRENDING_RESERVE;
const PAIRING_BATCH_SIZE = 4;
const MAX_PAIRING_ATTEMPTS_PER_PASS = 24;

const pairKey = (a: string, b: string): string =>
  [a.toLowerCase(), b.toLowerCase()].sort().join('|');

/**
 * Today's battles, in play order: curated rivalries, then a front-page
 * face-off discovered through the API, then the community's pitch.
 *
 * - The community's pitch has the first claim on its slot. `pitches` is ranked,
 *   best first: the first one that resolves takes the slot, so a pitch that is
 *   quiet, unreadable or ends in a tie does not cost the day its pitch. The
 *   attempts are capped (MAX_RANKED_PITCHES) because each can read two
 *   communities out of the MAIN_FIGHTER_BUDGET.
 * - A community fights once a day, so no pairing repeats a community.
 * - Anything that fails to resolve (renamed, banned, quiet, or the front page
 *   unreadable) is skipped and the next rivalry steps in, so a day is never
 *   short. Fewer than BATTLES_PER_DAY come back only if the Reddit API is down.
 */
export const buildBattles = async (
  day: number,
  pitches: readonly CommunityPitch[],
  deps: {
    /** Reads one community. Tests pass their own. */
    loader?: (name: string, window?: Window) => Promise<Fighter | null>;
    /** Reads the front page. Tests pass their own. */
    frontPage?: FrontPageReader;
  } = {}
): Promise<BattleDef[]> => {
  const startedAt = performance.now();
  const read = deps.loader ?? loadFighter;
  const fighterCache = new Map<string, Promise<Fighter | null>>();
  // Reads started per pool. A read that comes back empty still counts: it cost
  // the same Reddit calls.
  const started = { main: 0, trending: 0 };
  const budget = { main: MAIN_FIGHTER_BUDGET, trending: TRENDING_RESERVE };
  const refused = new Set<'main' | 'trending'>();
  // Keyed by name and window: the same community read for a different window
  // is a different set of numbers. A community already read is free for either
  // pool; a new one is charged to the pool that asked.
  const loadFor = (pool: 'main' | 'trending') =>
    (name: string, window: Window = 'week'): Promise<Fighter | null> => {
      const key = `${name.toLowerCase()}|${window}`;
      let pending = fighterCache.get(key);
      if (!pending) {
        if (started[pool] >= budget[pool]) {
          if (!refused.has(pool)) {
            refused.add(pool);
            console.warn(`buildBattles: the ${pool} fighter budget (${budget[pool]}) is spent`);
          }
          return Promise.resolve(null);
        }
        started[pool] += 1;
        pending = read(name, window);
        fighterCache.set(key, pending);
      }
      return pending;
    };
  const load = loadFor('main');
  const loadTrending = loadFor('trending');
  const fighting = new Set<string>();
  const reserve = (battle: BattleDef) => {
    fighting.add(battle.a.toLowerCase());
    fighting.add(battle.b.toLowerCase());
  };
  const isFree = (battle: BattleDef): boolean =>
    !fighting.has(battle.a.toLowerCase()) &&
    !fighting.has(battle.b.toLowerCase());

  const { battle: pitch, attempts: pitchAttempts } = await resolveRankedPitch(pitches, load);
  if (pitch) {
    reserve(pitch);
  }

  const rivalries: BattleDef[] = [];
  const tried = new Set<string>();
  // Blowouts (an obvious winner) are capped per day. Ones passed over are kept
  // as spares, so a day is still never short.
  let blowouts = pitch && isBlowout(pitch) ? 1 : 0;
  const spares: BattleDef[] = [];
  const addRivalries = async (candidates: Pairing[], upTo: number) => {
    let attempts = 0;
    for (let offset = 0; offset < candidates.length && attempts < MAX_PAIRING_ATTEMPTS_PER_PASS; offset += PAIRING_BATCH_SIZE) {
      if (rivalries.length >= upTo || started.main >= budget.main) return;
      const batch: Pairing[] = [];
      for (const candidate of candidates.slice(offset, offset + PAIRING_BATCH_SIZE)) {
        const key = pairKey(candidate.a, candidate.b);
        if (tried.has(key)) continue;
        tried.add(key);
        batch.push(candidate);
      }
      if (batch.length === 0) continue;
      attempts += batch.length;
      // Resolve a small bounded batch in parallel, then reserve in source order
      // so the curated rotation and blowout cap remain deterministic.
      const resolvedBatch = await Promise.all(
        batch.map((candidate) => resolvePairing(candidate, undefined, load))
      );
      for (const resolved of resolvedBatch) {
        if (rivalries.length >= upTo) return;
        if (!resolved || !isFree(resolved)) continue;
        if (isBlowout(resolved)) {
          if (blowouts >= MAX_BLOWOUTS) {
            spares.push(resolved);
            continue;
          }
          blowouts += 1;
        }
        reserve(resolved);
        rivalries.push(resolved);
      }
    }
  };
  const fillFromSpares = (upTo: number) => {
    for (const spare of spares) {
      if (rivalries.length >= upTo) {
        return;
      }
      if (!isFree(spare)) continue;
      if (isBlowout(spare) && blowouts >= MAX_BLOWOUTS) continue;
      if (isBlowout(spare)) blowouts += 1;
      reserve(spare);
      rivalries.push(spare);
    }
  };

  // Slots for everything except the pitch: rivalries plus one discovery.
  const slots = BATTLES_PER_DAY - (pitch ? 1 : 0);
  await addRivalries(candidatesFor(day), slots - 1);

  let trending = await discoverTrending(day, fighting, loadTrending, deps.frontPage);
  // The face-off counts against the same blowout limit as everything else.
  if (trending && isBlowout(trending)) {
    if (blowouts >= MAX_BLOWOUTS) {
      spares.push(trending);
      trending = null;
    } else {
      blowouts += 1;
    }
  }
  if (trending) {
    reserve(trending);
  }

  // No discovery today means another rivalry takes its slot. Backfill also
  // covers a pitch that didn't resolve, drawing on a different stretch of the
  // rotation so it never reuses today's opening slots.
  const rivalryTarget = slots - (trending ? 1 : 0);
  await addRivalries(candidatesFor(day), rivalryTarget);
  await addRivalries(candidatesFor(day + 1000), rivalryTarget);
  fillFromSpares(rivalryTarget);

  // The day builds: the widest gap (an easy call) first, the narrowest last.
  const selected = easiestFirst([
    ...rivalries,
    ...(trending ? [trending] : []),
    ...(pitch ? [pitch] : []),
  ]);
  // Fetch styles only for the six communities actually shown in today's game,
  // never for every candidate considered during the rotation.
  await Promise.all(selected.map(async (battle) => {
    const window = windowOfMetric(battle.metric);
    const [fa, fb] = await Promise.all([load(battle.a, window), load(battle.b, window)]);
    const [iconA, iconB] = await Promise.all([
      fa ? loadIcon(fa.id) : Promise.resolve(undefined),
      fb ? loadIcon(fb.id) : Promise.resolve(undefined),
    ]);
    if (iconA) battle.iconA = iconA;
    if (iconB) battle.iconB = iconB;
  }));
  logDuration('reddit.buildBattles', startedAt, {
    fighterCount: fighterCache.size,
    mainReads: started.main,
    trendingReads: started.trending,
    battleCount: selected.length,
    pitchAttempts,
  });
  return selected;
};
