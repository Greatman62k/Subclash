import type {
  Battle,
  BattleKind,
  MetricId,
  Pitch,
  PostRef,
  Side,
} from '../shared/game';
import { BATTLES_PER_DAY } from '../shared/game';

// Server only. Matchups, battles and the daily rotation. The curated pool of
// pairings lives in ./pairings.ts so this file stays about the logic.
import type { Pairing } from './pairings';
import { PAIRINGS } from './pairings';
export type { Pairing } from './pairings';
export { PAIRINGS } from './pairings';

/** What it takes to resolve a fight: a pairing, minus the lore (pitches have none). */
export type Matchup = Omit<Pairing, 'lore' | 'metric'> & { lore?: string; metric: MetricId };

/** A matchup plus the stats pulled from the Reddit API when the post was made. */
export type BattleDef = Matchup & {
  author?: string;
  /** Source comment ID for deletion propagation; metadata only, not shown to players. */
  pitchCommentId?: string;
  /** Source game post containing the community pitch comment; ID metadata only. */
  pitchSourcePostId?: string;
  kind?: BattleKind;
  statA: number;
  statB: number;
  /** Snapshot of how the battle is judged, taken when it was built. */
  question?: string;
  unit?: string;
  /** Locked at build time, so every grading site agrees. Absent on older posts. */
  winner?: Side | 'draw';
  topA: PostRef | null;
  topB: PostRef | null;
  /** Community icons read from the Reddit API, when there are any. */
  iconA?: string;
  iconB?: string;
};

export type CommunityPitch = Pitch & { author: string; commentId: string; sourcePostId: string };

const mod = (n: number, m: number): number => ((n % m) + m) % m;

/**
 * Candidate pairings for a day, in order of preference. Each day starts at its
 * own slot in the rotation, so a pairing that fails to resolve through the
 * API only pushes the next candidate in. It never shifts tomorrow's slot.
 */
export const candidatesFor = (day: number): Pairing[] => {
  const start = day * BATTLES_PER_DAY;
  const out: Pairing[] = [];
  for (let k = 0; k < PAIRINGS.length; k++) {
    const pairing = PAIRINGS[mod(start + k, PAIRINGS.length)];
    if (pairing) {
      out.push(pairing);
    }
  }
  return out;
};

/** Strips the server-only fields so a battle is safe to send to the client. */
export const publicBattle = (battle: BattleDef): Battle => {
  const out: Battle = { a: battle.a, b: battle.b, metric: battle.metric };
  if (battle.question !== undefined) {
    out.question = battle.question;
  }
  if (battle.unit !== undefined) {
    out.unit = battle.unit;
  }
  if (battle.author !== undefined) {
    out.author = battle.author;
  }
  if (battle.kind !== undefined) {
    out.kind = battle.kind;
  }
  if (battle.lore !== undefined) {
    out.lore = battle.lore;
  }
  if (battle.iconA !== undefined) {
    out.iconA = battle.iconA;
  }
  if (battle.iconB !== undefined) {
    out.iconB = battle.iconB;
  }
  return out;
};

const samePair = (
  x: { a: string; b: string },
  y: { a: string; b: string }
): boolean => {
  const k = (v: { a: string; b: string }) =>
    [v.a.toLowerCase(), v.b.toLowerCase()].sort().join('|');
  return k(x) === k(y);
};

/** True if a pitched matchup is already in the curated pool, in either order. */
export const isCurated = (pitch: { a: string; b: string }): boolean =>
  PAIRINGS.some((pairing) => samePair(pairing, pitch));
