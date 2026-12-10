// SubClash: takes, result comments and the shareable card text.

import { APP_NAME, NAME_ALTERNATION } from './constants';
import { nameOf } from './metrics';
import { earlyNote, isEarlyRead } from './scoring';
import type { DayTitleId, LastRecap, MyResult } from './types';
import { titlesFor } from './verdicts';

/** The teaser about yesterday's closest fight, labelled when it is thin. */
export const lastFightLine = (last: LastRecap): string => {
  const line = `Yesterday's closest fight: ${last.a} vs ${last.b}, split ${last.leanA}/${100 - last.leanA}.`;
  return isEarlyRead(last.players)
    ? `${line} Early read from ${last.players} ${last.players === 1 ? 'player' : 'players'}.`
    : line;
};

/**
 * A feed-card hook from yesterday's closest fight: how the crowd split. Null
 * while too few people played for a split to mean anything, since a hook built
 * on one player's pick would mislead.
 */
export const crowdTeaseLine = (last: LastRecap): string | null =>
  isEarlyRead(last.players)
    ? null
    : `Yesterday's crowd split ${last.leanA}/${100 - last.leanA} on ${last.a} vs ${last.b}.`;

/** The longest hot take a player can attach to their result. */
export const TAKE_MAX = 140;

/** A take shorter than this is noise. */
export const TAKE_MIN = 6;

/** One line, trimmed, length-validated, and capped identically on client/server. */
export const cleanTake = (raw: string): string => {
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, TAKE_MAX).trim();
  return cleaned.length >= TAKE_MIN ? cleaned : '';
};

/** How every result comment begins. Used to write one and to recognise one. */
export const RESULT_MARK = `**${APP_NAME} #`;

/** Also matches comments posted before the emoji was dropped. */
const RESULT_START = new RegExp(`^(?:\\u2694\\uFE0F? )?\\*\\*(?:${NAME_ALTERNATION}) #`);

/** How many hot takes the result card shows. */
export const TAKES_SHOWN = 3;

/**
 * The hot take inside a result comment, or null when it has none.
 *
 * Only a result comment (it starts with RESULT_MARK) can carry a take, as its
 * last quoted line. Plain comments, pitches and anything else never count, so
 * free-form text from outside the game cannot surface in it. A take that
 * contains a link is dropped. The server additionally requires the comment to
 * be one the app recorded as posted through the game.
 */
export const extractTake = (body: string): string | null => {
  const text = body.trim();
  if (!RESULT_START.test(text)) {
    return null;
  }
  const quoted = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('>'));
  const last = quoted[quoted.length - 1];
  const take = last ? cleanTake(last.replace(/^>+\s*/, '')) : '';
  if (take.length < TAKE_MIN || /https?:\/\/|www\./i.test(take)) {
    return null;
  }
  return take;
};

/**
 * The comment a player posts to start the argument. Same text server and
 * client, so the preview the player approves is exactly what gets posted. An
 * optional hot take goes last, as a quote, so the comment ends in their voice.
 * `placement` is the player's alignment chart line, when they have one.
 */
export const shareText = (
  edition: number,
  mine: MyResult,
  take = '',
  placement = ''
): string => {
  const start = shareBody(edition, mine);
  const withPlacement = placement ? `${start}\n\n${placement}` : start;
  const body = `${withPlacement}\n\n_Provisional until the edition closes; crowd points may change._`;
  const line = cleanTake(take);
  return line ? `${body}\n\n> ${line}` : body;
};

/** "Rounds: 92 · 60 · 14". Scores only, so it spoils no winners. */
export const roundLine = (mine: MyResult): string =>
  `Rounds: ${mine.battles.map((b) => b.points).join(' · ')}`;

/**
 * "Titles: Oracle · Contrarian", or "" when the day earned none. `skip` leaves
 * out a title the caller has already said in another way.
 */
export const titlesLine = (mine: MyResult, skip: readonly DayTitleId[] = []): string => {
  const titles = titlesFor(mine).filter((t) => !skip.includes(t.id));
  return titles.length > 0 ? `Titles: ${titles.map((t) => t.name).join(' · ')}` : '';
};

/**
 * What the share sheet sends from the result card. Unlike the comment, it
 * names no winners, so a friend can still play the day.
 */
export const cardText = (
  edition: number,
  mine: MyResult,
  title: string,
  /** Titles the headline `title` already says, so they are not said twice. */
  covers: readonly DayTitleId[] = []
): string =>
  `${APP_NAME} #${edition}: ${mine.total}/${mine.maxTotal}, ${title}. ${roundLine(mine)}.${titlesSentence(mine, covers)} Can you read the room better?`;

const titlesSentence = (mine: MyResult, skip: readonly DayTitleId[] = []): string => {
  const line = titlesLine(mine, skip);
  return line ? ` ${line}.` : '';
};

const shareBody = (edition: number, mine: MyResult): string => {
  const titles = titlesLine(mine);
  const header = `${RESULT_MARK}${edition}**: ${mine.total}/${mine.maxTotal}\n\n${roundLine(mine)}${titles ? `\n\n${titles}` : ''}`;

  const upset = mine.upset === null ? undefined : mine.battles[mine.upset];
  if (upset && upset.winner !== 'draw') {
    // Names the matchup only. The winner and the stats stay out of the public
    // comment so nobody is spoiled before they play.
    return `${header}\n\nThe crowd got one wrong${earlyNote(upset.players)}: **r/${upset.a}** vs **r/${upset.b}**. Who would you have backed?`;
  }

  const fight = mine.fight === null ? undefined : mine.battles[mine.fight];
  if (fight) {
    // Like the upset line, no crowd numbers: they stay behind the game.
    const backed = nameOf(fight, fight.pick);
    return `${header}\n\nClosest fight: **r/${fight.a}** vs **r/${fight.b}**. I backed r/${backed}. Pick a side.`;
  }

  const first = mine.battles[0];
  return first
    ? `${header}\n\nToday's opener: **r/${first.a}** vs **r/${first.b}**. Who are you backing?`
    : header;
};
