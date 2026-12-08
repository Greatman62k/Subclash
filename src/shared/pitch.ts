// SubClash: community pitches, cleaned and parsed from player text.

import { APP_NAME } from './constants';
import { METRIC_INFO, canonicalMetricId, describeJudge, isJudgeLabelLine, parseJudgeLabel, parseMetricId } from './metrics';
import type { Battle, Metric, Pitch } from './types';
import { checkWord } from './words';
import type { BannedList, WordProblem } from './words';

const SUB_NAME = /^[A-Za-z0-9_]{3,21}$/;

/** Strips "r/", "/r/" and whitespace. Returns null if it is not a subreddit name. */
export const cleanSubName = (raw: string): string | null => {
  const name = raw
    .trim()
    .replace(/^\/?r\//i, '')
    .replace(/\/$/, '');
  return SUB_NAME.test(name) ? name : null;
};

/** Why a pitch was refused, so a caller can say something useful. */
export type PitchInputCheck =
  | { ok: true; pitch: Pitch }
  | { ok: false; problem: 'names' | 'metric' }
  | { ok: false; problem: 'word'; word: WordProblem };

/**
 * Normalises and validates a pitch, and says why when it can't be used. This
 * is the one gate every pitch passes, the form's request and a hand-typed
 * comment read by parsePitch alike, so a word is checked here and not only in
 * the form. `banned` is the moderators' own word list, which only the server has.
 */
export const checkPitchInput = (
  raw: {
    a: string;
    b: string;
    metric: string;
  },
  banned?: BannedList
): PitchInputCheck => {
  const a = cleanSubName(raw.a);
  const b = cleanSubName(raw.b);
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) {
    return { ok: false, problem: 'names' };
  }
  // Either an original id ("size") or "stat:window:direction", with a fourth
  // part for a word. Always stored in one canonical form, so the same
  // judgement is never two different ids.
  const metric = canonicalMetricId(raw.metric);
  if (!metric) {
    return { ok: false, problem: 'metric' };
  }
  const word = parseMetricId(metric)?.word;
  if (word !== undefined) {
    // The word is printed in public comments: letters and digits, a length
    // cap, no banned word, and not the name of either community.
    const problem = checkWord(word, [a, b], banned);
    if (problem) {
      return { ok: false, problem: 'word', word: problem };
    }
  }
  return { ok: true, pitch: { a, b, metric } };
};

/** Normalises and validates a pitch. Returns null if it can't be used. */
export const cleanPitch = (
  raw: {
    a: string;
    b: string;
    metric: string;
  },
  banned?: BannedList
): Pitch | null => {
  const checked = checkPitchInput(raw, banned);
  return checked.ok ? checked.pitch : null;
};

/** The comment the app posts when a player pitches tomorrow's battle. */
export const formatPitch = (pitch: Pitch): string => {
  const judge = parseMetricId(pitch.metric) ?? parseMetricId('topScore');
  const judged = judge ? describeJudge(judge) : METRIC_INFO.topScore.short;
  return `**Pitch for tomorrow's ${APP_NAME}**\n\n**r/${pitch.a} vs r/${pitch.b}**\n\nJudged on: ${judged}\n\n_Discuss this pitch and ask a moderator to reply \`!approve\` for it to enter tomorrow's post._`;
};

/** The original hand-typed keywords, each one a whole word. */
const keywordOf = (word: string): Metric | null => {
  switch (word.toLowerCase()) {
    case 'members':
    case 'subscribers':
    case 'size':
    case 'bigger':
    case 'biggest':
      return 'size';
    case 'comments':
    case 'buzz':
    case 'chatty':
    case 'chattier':
    case 'chattiest':
      return 'buzz';
    case 'score':
      return 'topScore';
    default:
      return null;
  }
};

const KEYWORDS = 'members|subscribers|size|bigger|biggest|comments|buzz|chatty|chattier|chattiest|score';

/** A keyword straight after a lead-in such as "judged on" or "judged by the". */
const AFTER_LEAD_IN = new RegExp(
  `\\b(?:judge|judged|judging|decided|settled)\\s+(?:on|by)\\s+(?:the\\s+)?(${KEYWORDS})\\b`,
  'i'
);

const LEADING_MARKS = /^[\s*_>\-\u2013\u2014:;,|(\u00b7]+/;

/** Strips markdown emphasis, separators and end punctuation around a line that may be only a keyword. */
const trimLine = (line: string): string => line.replace(LEADING_MARKS, '').replace(/[\s*_.!?)]+$/, '');

/**
 * A short question that asks for the keyword outright: "who is chattiest?",
 * "which has more members?", "who gets the most comments?". This is a closed
 * grammar, not a keyword search: an opener ("who", "which", "which one"), one
 * of a few verbs, only filler words (the, more, most, higher, biggest...) and
 * then the keyword, ending the line with "?". Anything else around the keyword
 * is not a match, so a question that changes what is asked ("who has fewer
 * comments?", "who has more comments per member?", "who is bigger or
 * chattier?", "what about size?") is never read as the plain keyword. Where it
 * does not match, the pitch is read as before.
 */
const QUESTION = new RegExp(
  '^(?:(?:so|ok|okay|well|hey)[,\\s]+)?' +
    "(?:who|which(?:\\s+(?:one|sub|subreddit|community))?)" +
    "(?:'s|\\s+(?:is|are|has|have|gets?|got|wins?|will\\s+win|would\\s+win))" +
    '(?:\\s+(?:the|a|more|most|higher|highest|bigger|biggest|larger|largest|top))*' +
    `\\s+(${KEYWORDS})` +
    '(?:\\s+(?:of\\s+the\\s+two|of\\s+them|overall))?' +
    '[\\s*_]*\\?+[\\s*_)]*$',
  'i'
);

/** The metric a question line asks for, or null when the line is not such a question. */
const questionMetric = (line: string): Metric | null => {
  const keyword = QUESTION.exec(line.replace(LEADING_MARKS, ''))?.[1];
  return keyword === undefined ? null : keywordOf(keyword);
};

/** The line ends the question and holds nothing else: what is left after the matchup is only "?". */
const ONLY_QUESTION_MARK = /^[\s*_)]*\?+[\s*_)]*$/;

/**
 * The original hand-typed keyword, read only where it is plainly the answer:
 * a line that is nothing but the keyword ("members", "**comments**"), a
 * keyword straight after "judged on" or "judged by", or a short question that
 * asks for it ("who is chattiest?", see QUESTION). The text after the
 * matchup is never scanned as a whole, so "judged by comments, not size" is
 * comments and "we need more members to vote" says nothing about the metric.
 * Null when there is none, so a caller can tell "no keyword" from "topScore".
 */
const keywordMetric = (rest: string, before = ''): Metric | null => {
  const lines = rest.split(/\r?\n/);
  // "Which is chattiest: r/cats vs r/dogs?" asks before it names the matchup.
  if (before.trim() !== '' && ONLY_QUESTION_MARK.test(lines[0] ?? '')) {
    const asked = questionMetric(`${before.trim().replace(/[\s:,\-\u2013\u2014]+$/, '')}?`);
    if (asked !== null) {
      return asked;
    }
  }
  for (const line of lines) {
    const lead = AFTER_LEAD_IN.exec(line)?.[1];
    if (lead !== undefined) {
      return keywordOf(lead);
    }
    const asked = questionMetric(line);
    if (asked !== null) {
      return asked;
    }
    const bare = trimLine(line);
    if (/^[A-Za-z]+$/.test(bare)) {
      const metric = keywordOf(bare);
      if (metric !== null) {
        return metric;
      }
    }
  }
  return null;
};

const VERSUS =
  /\/?r\/([A-Za-z0-9_]{3,21})\s+(?:vs\.?|v\.?|versus|x|against)\s+\/?r\/([A-Za-z0-9_]{3,21})/i;

const JUDGED_LINE = /^[ \t]*judged on:[ \t]*(.+)$/im;

/**
 * What a comment says it is judged on.
 *
 * 1. A "Judged on:" line is the app's own format, so only that line is read:
 *    the structured text first, then a single bare original keyword. Reading
 *    the whole comment would let a pitch that merely mentions "comments"
 *    change its metric. A line that is neither is not guessed at: the pitch is
 *    dropped.
 * 2. Without that line it is hand-typed. A line in the structured format
 *    ("Average comments · past month · lower wins") is read on its own and
 *    never guessed at: if it does not parse, the pitch is dropped, because
 *    a keyword read out of it would flip its meaning. Otherwise a keyword is
 *    accepted only where it is plainly the answer (see keywordMetric), and the
 *    top-post score is the default.
 */
const metricFromComment = (body: string, rest: string, before = ''): string | null => {
  const line = JUDGED_LINE.exec(body)?.[1];
  if (line !== undefined) {
    // The original app wrote one bare keyword here ("comments"). Anything
    // longer that is not the structured format is dropped: reading a keyword
    // out of "Average comments · past decade · lower wins" would flip its meaning.
    const bare = line.replace(/[*_\s]/g, '');
    return parseJudgeLabel(line) ?? (/^[A-Za-z]+$/.test(bare) ? keywordOf(bare) : null);
  }
  const structured = rest.split(/\r?\n/).find(isJudgeLabelLine);
  if (structured !== undefined) {
    return parseJudgeLabel(structured);
  }
  return parseJudgeLabel(rest) ?? keywordMetric(rest, before) ?? 'topScore';
};

/**
 * Reads a pitch out of a comment body. Accepts the app's own format and a
 * hand-typed "r/cats vs r/dogs" line, optionally followed by what to judge on
 * ("members", "comments" or "score").
 */
export const parsePitch = (body: string, banned?: BannedList): Pitch | null => {
  const match = VERSUS.exec(body);
  if (!match) {
    return null;
  }
  const rest = body.slice(match.index + match[0].length);
  // What comes before the matchup on its own line, for a question asked ahead of it.
  const before = body.slice(body.lastIndexOf('\n', match.index - 1) + 1, match.index);
  const metric = metricFromComment(body, rest, before);
  if (!metric) {
    return null;
  }
  return cleanPitch(
    {
      a: match[1] ?? '',
      b: match[2] ?? '',
      metric,
    },
    banned
  );
};

/**
 * The index of the battle this player pitched, or -1 when none of today's
 * battles is theirs. Reddit names are case-insensitive, so the comparison is
 * too. The server calls this, so a splash never has to carry the player's own
 * username just to say "your pitch is live".
 */
export const ownPitchIndex = (
  battles: readonly Pick<Battle, 'author'>[],
  username: string
): number => {
  const me = username.trim().toLowerCase();
  if (me === '') return -1;
  return battles.findIndex((b) => b.author !== undefined && b.author.toLowerCase() === me);
};
