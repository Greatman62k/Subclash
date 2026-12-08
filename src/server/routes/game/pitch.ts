import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ErrorBody, GameState, PitchRequest } from '../../../shared/game';
import { checkPitchInput, formatPitch, parsePitch, wordProblemText } from '../../../shared/game';
import { isCompletedInteractionClaim } from '../../claim-utils';
import { commentAsPlayer } from '../../core/as-player';
import {
  claimPitch,
  claimPitchAttempt,
  completePitch,
  interactionClaimValue,
  isStaleInteractionClaim,
  releasePitch,
  rememberPostedComment,
} from '../../core/claims';
import { readGate } from '../../core/edition';
import { isPostClosed, pitchedKey } from '../../core/hive';
import { loadAllowedWords, loadBannedWords } from '../../core/banned-words';
import { pitchHash } from '../../pitch-hash';
import { checkPitch } from '../../core/reddit-data';
import { creditPitched } from '../../core/pitch-stats';
import { recordPitch } from '../../core/stats';
import { buildState } from './build-state';
import { fail } from './common';

export const pitch = new Hono();

/**
 * The words the moderators have allowed. The form checks a word in the browser
 * before the server does, and would otherwise refuse an allowed word that the
 * built-in list catches. Not secret: an allowed word is one players may use.
 */
pitch.get('/pitch/allowed-words', async (c) => c.json<string[]>(await loadAllowedWords()));

pitch.post('/pitch', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorBody>(fail('postId is missing from context'), 400);
  }

  try {
    const username = await reddit.getCurrentUsername();
    if (!username) {
      return c.json<ErrorBody>(fail('Log in to Reddit to pitch a battle'), 401);
    }

    const raw: unknown = await c.req.json().catch(() => null);
    const field = (name: keyof PitchRequest): string => {
      const value: unknown = typeof raw === 'object' && raw !== null ? Reflect.get(raw, name) : undefined;
      return typeof value === 'string' ? value : '';
    };
    const checked = checkPitchInput(
      { a: field('a'), b: field('b'), metric: field('metric') },
      await loadBannedWords()
    );
    if (!checked.ok) {
      const message =
        checked.problem === 'word'
          ? wordProblemText(checked.word)
          : checked.problem === 'metric'
            ? 'Pick what the battle is judged on.'
            : 'Enter two different subreddit names, like cats and dogs.';
      return c.json<ErrorBody>(fail(message), 400);
    }
    const pitch = checked.pitch;

    const { day, test, closed } = await readGate(postId);
    if (day === null || closed) {
      return c.json<ErrorBody>(fail('This edition has closed to new pitches.'), 409);
    }
    if (test) {
      return c.json<ErrorBody>(fail('Pitches are disabled on moderator test posts.'), 403);
    }

    if (!(await claimPitchAttempt(postId, username))) {
      return c.json<ErrorBody>(fail('Please wait a minute before trying another pitch.'), 429);
    }
    const check = await checkPitch(pitch);
    if (check === 'curated') {
      return c.json<ErrorBody>(fail("That rivalry is already in the rotation. Try a fresh one."), 409);
    }
    if (check === 'metric-unavailable') {
      return c.json<ErrorBody>(fail('One of those communities does not have the data needed for that metric. Choose another metric or matchup.'), 400);
    }
    if (check === 'quiet') {
      return c.json<ErrorBody>(fail('One of those communities is too quiet in that time window for this stat. Try a longer window or a different stat.'), 400);
    }
    if (check === 'tie') {
      return c.json<ErrorBody>(fail('Those two are level on that right now, so there would be no winner. Try another stat or time window.'), 400);
    }
    if (check === 'unreadable') {
      return c.json<ErrorBody>(fail("Couldn't read one of those communities. Check the spelling, and note that private and NSFW subs can't fight."), 400);
    }
    const pitchText = formatPitch(pitch);
    const marker = await interactionClaimValue(pitchedKey(postId), username);
    if (isCompletedInteractionClaim(marker)) {
      return c.json<ErrorBody>(fail('You already pitched a battle on this post.'), 409);
    }
    if (isStaleInteractionClaim(marker)) {
      const comments = await reddit.getComments({ postId, sort: 'new', limit: 1000, pageSize: 100 }).all();
      const existing = comments.find((comment) =>
        comment.authorName.toLowerCase() === username.toLowerCase() && parsePitch(comment.body) !== null
      );
      if (existing) {
        // Found after a crash: hash what is there now, which is before any approval could have happened.
        const remembered = await rememberPostedComment(existing.id, postId, username, 'pitch', pitchHash(existing.body));
        if (!remembered) {
          return c.json<ErrorBody>(fail('That pitch comment was deleted before it could be recorded.'), 409);
        }
        const token = await claimPitch(postId, username);
        // A crash after posting skipped the count the first time; the marker makes this safe to repeat.
        if (token && await completePitch(postId, username, token, existing.id)) await creditPitched(postId, username);
        return c.json<ErrorBody>(fail('You already pitched a battle on this post.'), 409);
      }
    }
    const token = await claimPitch(postId, username);
    if (!token) return c.json<ErrorBody>(fail('You already pitched a battle on this post.'), 409);

    // As above: once Reddit has the pitch comment, keep the claim so a retry
    // cannot post it twice.
    let posted: string | null = null;
    try {
      if (await isPostClosed(postId, day)) {
        await releasePitch(postId, username, token);
        return c.json<ErrorBody>(fail('This edition has closed to new pitches.'), 409);
      }
      posted = await commentAsPlayer(postId, pitchText, username);
      if (!posted) {
        await releasePitch(postId, username, token);
        return c.json<ErrorBody>(
          fail("Posting as you isn't enabled for this app yet. Copy your pitch and post it in the comments."),
          403
        );
      }
      const remembered = await rememberPostedComment(posted, postId, username, 'pitch', pitchHash(pitchText));
      if (!remembered) {
        await releasePitch(postId, username, token);
        return c.json<ErrorBody>(fail('Your pitch comment was deleted before it could be recorded.'), 409);
      }
      const completed = await completePitch(postId, username, token, posted);
      if (!completed) {
        await releasePitch(postId, username, token);
        return c.json<ErrorBody>(fail('Your pitch could not be recorded. Check the comments before trying again.'), 409);
      }
      await recordPitch(day);
      await creditPitched(postId, username);
      return c.json<GameState>(await buildState(postId, username));
    } catch (error) {
      if (posted === null) await releasePitch(postId, username, token);
      throw error;
    }
  } catch (error) {
    console.error('pitch failed', error);
    return c.json<ErrorBody>(
      fail('Could not post your pitch. Try again.'),
      500
    );
  }
});
