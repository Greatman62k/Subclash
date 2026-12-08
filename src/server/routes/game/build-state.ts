import { context, redis, reddit } from '@devvit/web/server';
import { T3 } from '@devvit/shared-types/tid.js';
import type { GameState } from '../../../shared/game';
import { editionFor, ownPitchIndex, parsePitch } from '../../../shared/game';
import { isCompletedInteractionClaim } from '../../claim-utils';
import { publicBattle } from '../../content';
import { readBeat } from '../../core/bests';
import { readChart } from '../../core/chart';
import {
  claimPitch,
  completePitch,
  rememberPostedComment,
} from '../../core/claims';
import { loadEdition } from '../../core/edition';
import { loadPrevious, recapFrom, resultsKey, commentedKey, pitchedKey } from '../../core/hive';
import { together } from '../../core/together';
import { logDuration } from '../../core/telemetry';
import { readWar } from '../../core/war';
import { outcomeFor, resultFor } from './results';
import { EMPTY_PITCH_STATS } from '../../core/pitch-stats';
import { EMPTY_USER_RECORD, readUserRecord, readXpCounted, xpStateFrom } from '../../core/user-record';
import { LOGGED_OUT_NAME } from './common';
import { readPitchStatus } from './pitch-status';
import { parseStored, readStreak } from './stored-play';

export const buildState = async (postId: string, username: string): Promise<GameState> => {
  const startedAt = performance.now();
  const loggedOut = username === LOGGED_OUT_NAME;
  // Two rounds (see core/edition.ts). Closing/finalization is owned by the
  // scheduler, never a page-load request, and the frozen aggregate remains
  // readable while the scheduler finalizes records.
  const { edition, early, next } = await loadEdition(postId, {
    // About the viewer or the app as a whole, not about this edition: read with it.
    early: () => together([
      () => redis.hGet(resultsKey(postId), username).then(parseStored),
      () => redis.hGet(pitchedKey(postId), username),
      () => redis.hGet(commentedKey(postId), username),
      () => readWar(),
    ]),
    // Needs the day, the test flag or the battles: read beside the crowd's counts.
    next: ({ day, test, battles }, [stored, pitched]) =>
      together([
        // Yesterday's edition: the teaser is the same for everyone, so this is all it takes.
        () => loadPrevious(day),
        () => readStreak(username, day, test ? postId : undefined),
        // The player's one hash (bests, pitch counters, banked XP) in one call.
        () => readUserRecord(username),
        // Whether this edition's XP is already in it. Only a played edition shows XP, and a test
        // edition never touches lifetime records, so only those pay for the marker. It is read in
        // this round, with the record: the finalizer commits both at once.
        () => (stored && !test ? readXpCounted(postId, username) : null),
        () => (stored ? readChart(postId, day, battles.map(publicBattle), username) : null),
        // The status of a pitch that is already recorded as sent: nothing about it waits for the counts.
        () => (isCompletedInteractionClaim(pitched) ? readPitchStatus(pitched, day) : null),
      ]),
  });
  const { battles, day, test, closed, agg } = edition;
  const [stored, pitched, commented, war] = early;
  const [previous, streak, record, xpCounted, chart, recordedPitch] = next;
  // A failed read of the hash shows as no bests, no pitch counters and no XP bar.
  const { bests, pitchStats } = record ?? EMPTY_USER_RECORD;

  let pitchedDone = isCompletedInteractionClaim(pitched);
  let pitchMarker = pitched;
  if (pitched === '1') {
    // Upgrade legacy markers written before a pitch was actually submitted.
    const comments = await reddit.getComments({ postId: T3(postId), sort: 'new', limit: 1000, pageSize: 100 }).all();
    const legacyPitch = comments.find((comment) =>
      comment.authorName.toLowerCase() === username.toLowerCase() && parsePitch(comment.body) !== null
    );
    if (legacyPitch) {
      const remembered = await rememberPostedComment(legacyPitch.id, postId, username, 'pitch');
      const token = remembered ? await claimPitch(postId, username) : null;
      pitchedDone = Boolean(token && await completePitch(postId, username, token, legacyPitch.id));
      if (!pitchedDone) await redis.hDel(pitchedKey(postId), [username]);
      else pitchMarker = await redis.hGet(pitchedKey(postId), username);
    } else {
      await redis.hDel(pitchedKey(postId), [username]);
    }
  }
  // Hot takes are only shown once the player has locked in: reading them first
  // would let a comment give away a winner.
  // Social comments are loaded on demand; keep core game state independent of Reddit thread reads.
  const takes: GameState['takes'] = [];
  const mine = stored ? resultFor(battles, agg, stored, day) : null;
  // Where the finished day stands among everyone: only for a closed, finalized edition.
  const beat = closed && mine ? await readBeat(postId, mine.total, agg.players) : null;
  const pitchIndex = ownPitchIndex(battles, username);
  // A marker upgraded just now was not read with the rest, so its status is read here.
  const pitch = !pitchedDone ? null : pitched === '1' ? await readPitchStatus(pitchMarker, day) : recordedPitch;
  const state: GameState = {
    postId,
    username,
    closed,
    test,
    dayNumber: editionFor(day),
    // The stats are held back until the player has played: the answer is in
    // them. publicBattle strips them, resultFor adds them back after the lock.
    battles: battles.map(publicBattle),
    players: agg.players,
    mine,
    pitched: pitchedDone,
    yourPitch: pitchIndex >= 0 ? pitchIndex : null,
    pitch,
    // A logged-out viewer has no pitch record, whatever sits under the stand-in name.
    pitchStats: loggedOut ? EMPTY_PITCH_STATS : pitchStats,
    posted: isCompletedInteractionClaim(commented),
    subreddit: context.subredditName ?? '',
    last: recapFrom(previous),
    war,
    takes,
    chart,
    streak,
    bests,
    xp: stored && !test ? xpStateFrom(record, xpCounted) : null,
    // A closed edition the player never played has no result of their own, so
    // show how the day ended instead. A live edition never does: it would spoil it.
    outcome: closed && !stored ? outcomeFor(battles, agg) : null,
    beat,
  };
  logDuration('game.buildState', startedAt, { closed, played: stored !== null });
  return state;
};
