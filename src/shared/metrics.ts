// SubClash: what battles are judged on, and how stats and names are shown.

import type { BattleKind, Direction, Judge, Metric, MetricId, MetricInfo, Side, StatId, Window } from './types';
import { WORD_MAX, WORD_MIN, countWord, isWordShape } from './words';

export const METRICS: Metric[] = ['topScore', 'buzz', 'size'];

export const METRIC_INFO: Record<Metric, MetricInfo> = {
  topScore: {
    question: "Whose #1 post of the week has the higher Reddit score (upvotes minus downvotes)?",
    unit: 'net post score',
    keyword: 'score',
    short: 'Top post score',
  },
  buzz: {
    question: "Which community's up to 10 eligible top posts this week drew more comments in total?",
    unit: 'comments across up to 10 eligible top posts',
    keyword: 'comments',
    short: 'Top 10 comments',
  },
  size: {
    question: 'Which community has more members?',
    unit: 'members',
    keyword: 'members',
    short: 'Members',
  },
};

export const BATTLE_KINDS: BattleKind[] = ['rivalry', 'trending', 'pitch'];

/** True for the three metric ids that older posts and curated rivalries use. */
export const isLegacyMetric = (value: unknown): value is Metric =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(METRIC_INFO, value);

// ---------------------------------------------------------------------------
// The registry. A stat says how to compute its number, what it counts and how
// the question reads. Adding a stat is one entry here.
// ---------------------------------------------------------------------------

/**
 * The slice of a post the stats read. The title is the full one, for the word
 * count. `ageDays` is days since it was posted, to one decimal; it is absent
 * when Reddit did not say when.
 */
export type PostStat = { score: number; comments: number; title: string; ageDays?: number | undefined };

/** What a stat is computed from: one community's member count and eligible top posts. */
export type StatInput = {
  subscribers: number | null;
  posts: readonly PostStat[];
  /** Whole days since the community was created, when known. */
  ageDays?: number | null | undefined;
  /** Users online when it was read, when known. */
  active?: number | null | undefined;
};

type StatDef = {
  label: string;
  /** False for stats the time window does not change (member count). */
  windowed: boolean;
  /** True for a stat that counts a word the pitch names. */
  needsWord?: boolean;
  unit: string | ((word: string) => string);
  /** `when` is the window phrase, e.g. "the past month". `word` is empty for stats that take none. */
  question: (when: string, direction: Direction, word: string) => string;
  /**
   * The same question, short enough for a feed card. `when` is Reddit's own
   * label for the window ("this week", "today"). It keeps what changes the
   * answer (the stat, the window, the direction) and drops the fine print the
   * game shows in full. A stat without one shows its full question.
   */
  headline?: (when: string, direction: Direction, word: string) => string;
  /** `word` is only given to a stat with `needsWord`. */
  calc: (input: StatInput, word: string | undefined) => number | null;
};

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
const round1 = (n: number): number => Math.round(n * 10) / 10;
const average = (values: readonly number[]): number | null =>
  values.length === 0 ? null : round1(sum(values) / values.length);
const highest = (values: readonly number[]): number | null =>
  values.length === 0 ? null : Math.max(...values);
const scores = (input: StatInput): number[] => input.posts.map((post) => post.score);
const comments = (input: StatInput): number[] => input.posts.map((post) => post.comments);
const total = (values: number[]): number | null => (values.length === 0 ? null : sum(values));

const higher = (d: Direction): string => (d === 'more' ? 'higher' : 'lower');
const more = (d: Direction): string => (d === 'more' ? 'more' : 'fewer');
const older = (d: Direction): string => (d === 'more' ? 'older' : 'newer');

/** Every post's age, or null when there are no posts or any one is missing its date. */
const postAges = (input: StatInput): number[] | null => {
  const ages = input.posts.map((post) => post.ageDays);
  return ages.length > 0 && ages.every((age): age is number => typeof age === 'number') ? ages : null;
};

const STATS: Record<StatId, StatDef> = {
  bestPost: {
    label: 'Top post score',
    windowed: true,
    unit: 'net post score',
    question: (when, d) => `Whose #1 post of ${when} has the ${higher(d)} Reddit score?`,
    headline: (when, d) => `Whose #1 post ${when} scores ${higher(d)}?`,
    calc: (i) => highest(scores(i)),
  },
  totalScore: {
    label: 'Total score',
    windowed: true,
    unit: 'net score across up to 10 eligible top posts',
    question: (when, d) => `Whose up to 10 eligible top posts of ${when} have the ${higher(d)} combined score?`,
    headline: (when, d) => `Whose top posts ${when} score ${higher(d)} combined?`,
    calc: (i) => total(scores(i)),
  },
  avgScore: {
    label: 'Average score',
    windowed: true,
    unit: 'average net score per eligible top post',
    question: (when, d) => `Whose top posts of ${when} average a ${higher(d)} score?`,
    headline: (when, d) => `Whose top posts ${when} average a ${higher(d)} score?`,
    calc: (i) => average(scores(i)),
  },
  mostDiscussed: {
    label: 'Most-discussed post',
    windowed: true,
    unit: 'comments on the most-discussed top post',
    question: (when, d) => `Whose most-discussed top post of ${when} drew ${more(d)} comments?`,
    headline: (when, d) => `Whose most-discussed post ${when} drew ${more(d)} comments?`,
    calc: (i) => highest(comments(i)),
  },
  totalComments: {
    label: 'Total comments',
    windowed: true,
    unit: 'comments across up to 10 eligible top posts',
    question: (when, d) => `Whose up to 10 eligible top posts of ${when} drew ${more(d)} comments in total?`,
    headline: (when, d) => `Whose top posts ${when} drew ${more(d)} comments combined?`,
    calc: (i) => total(comments(i)),
  },
  avgComments: {
    label: 'Average comments',
    windowed: true,
    unit: 'average comments per eligible top post',
    question: (when, d) => `Whose top posts of ${when} average ${more(d)} comments each?`,
    headline: (when, d) => `Whose top posts ${when} average ${more(d)} comments?`,
    calc: (i) => average(comments(i)),
  },
  members: {
    label: 'Members',
    windowed: false,
    unit: 'members',
    question: (_when, d) => `Which community has ${more(d)} members?`,
    headline: (_when, d) => `Which community has ${more(d)} members?`,
    calc: (i) => i.subscribers,
  },
  wordCount: {
    label: 'Word count',
    windowed: true,
    needsWord: true,
    unit: (word) => `uses of "${word}" in up to 10 eligible top post titles`,
    question: (when, d, word) =>
      `Whose up to 10 eligible top posts of ${when} use "${word}" ${d === 'more' ? 'more' : 'less'} often in their titles?`,
    // 0 is a real answer (no title says it); a community with no posts is null.
    headline: (when, d, word) => `Whose top posts ${when} say "${word}" ${d === 'more' ? 'more' : 'less'} often?`,
    calc: (i, word) => (word ? total(i.posts.map((post) => countWord(post.title, word))) : null),
  },
  newestPost: {
    label: 'Newest top post',
    windowed: true,
    unit: 'days since the newest of up to 10 eligible top posts was posted',
    question: (when, d) => `Whose newest top post of ${when} is ${older(d)}?`,
    headline: (when, d) => `Whose newest top post ${when} is ${older(d)}?`,
    calc: (i) => {
      const ages = postAges(i);
      return ages ? Math.min(...ages) : null;
    },
  },
  oldestPost: {
    label: 'Oldest top post',
    windowed: true,
    unit: 'days since the oldest of up to 10 eligible top posts was posted',
    question: (when, d) => `Whose oldest top post of ${when} is ${older(d)}?`,
    headline: (when, d) => `Whose oldest top post ${when} is ${older(d)}?`,
    calc: (i) => {
      const ages = postAges(i);
      return ages ? Math.max(...ages) : null;
    },
  },
  communityAge: {
    label: 'Community age',
    windowed: false,
    unit: 'days since the community was created',
    question: (_when, d) => `Which community is ${older(d)}?`,
    headline: (_when, d) => `Which community is ${older(d)}?`,
    calc: (i) => i.ageDays ?? null,
  },
  activeUsers: {
    label: 'Active users',
    windowed: false,
    unit: 'users online when the edition was built',
    question: (_when, d) => `Which community had ${more(d)} users online when this edition was built?`,
    calc: (i) => i.active ?? null,
  },
};

const STAT_ORDER: StatId[] = [
  'bestPost', 'totalScore', 'avgScore', 'mostDiscussed', 'totalComments', 'avgComments',
  'members', 'wordCount', 'newestPost', 'oldestPost', 'communityAge', 'activeUsers',
];

const WINDOW_INFO: Record<Window, { label: string; phrase: string }> = {
  hour: { label: 'past hour', phrase: 'the past hour' },
  day: { label: 'past day', phrase: 'the past 24 hours' },
  week: { label: 'past week', phrase: 'the past week' },
  month: { label: 'past month', phrase: 'the past month' },
  year: { label: 'past year', phrase: 'the past year' },
  all: { label: 'all time', phrase: 'all time' },
};

/** Reddit's own labels for a top-posts window: what a player already reads in "Top: This Week". */
const WINDOW_HEADLINE: Record<Window, string> = {
  hour: 'this hour',
  day: 'today',
  week: 'this week',
  month: 'this month',
  year: 'this year',
  all: 'of all time',
};

const DIRECTION_LABEL: Record<Direction, string> = { more: 'higher wins', fewer: 'lower wins' };

/** What the pitch form offers, in order. */
export const STAT_OPTIONS: { id: StatId; label: string; windowed: boolean; needsWord: boolean }[] =
  STAT_ORDER.map((id) => ({
    id,
    label: STATS[id].label,
    windowed: STATS[id].windowed,
    needsWord: STATS[id].needsWord === true,
  }));
export const WINDOW_OPTIONS: { id: Window; label: string }[] =
  (['hour', 'day', 'week', 'month', 'year', 'all'] as const).map((id) => ({ id, label: WINDOW_INFO[id].label }));
export const DIRECTION_OPTIONS: { id: Direction; label: string }[] =
  (['more', 'fewer'] as const).map((id) => ({ id, label: DIRECTION_LABEL[id] }));

/**
 * A "fewer" battle can be won by being quiet: a community with three eligible
 * posts has few comments by default. So when lower wins, a post-based stat
 * needs this many eligible posts, or it counts as missing. It is 8 rather than
 * 10 because the NSFW filter can trim a full top-10 list.
 */
export const MIN_POSTS_FOR_FEWER = 8;

const LEGACY_JUDGE: Record<Metric, Judge> = {
  topScore: { stat: 'bestPost', window: 'week', direction: 'more' },
  buzz: { stat: 'totalComments', window: 'week', direction: 'more' },
  size: { stat: 'members', window: 'week', direction: 'more' },
};

const isStat = (value: string): value is StatId => Object.prototype.hasOwnProperty.call(STATS, value);
// "stat:window:direction", plus ":word" for a stat that counts one.
const ID_PATTERN = new RegExp(
  `^([A-Za-z]+):(hour|day|week|month|year|all):(more|fewer)(?::([A-Za-z0-9]{${WORD_MIN},${WORD_MAX}}))?$`
);

/**
 * Reads a metric id. Null when it is not one this version knows. A stat that
 * counts a word needs one, and any other stat must not have one. Only the
 * shape of the word is checked here (so a stored id always reads); whether it
 * is allowed is cleanPitch's job.
 */
export const parseMetricId = (id: string): Judge | null => {
  if (isLegacyMetric(id)) {
    return LEGACY_JUDGE[id];
  }
  const match = ID_PATTERN.exec(id);
  const stat = match?.[1];
  const window = match?.[2] as Window | undefined;
  const direction = match?.[3] as Direction | undefined;
  const word = match?.[4]?.toLowerCase();
  if (!stat || !isStat(stat) || !window || !direction) {
    return null;
  }
  if (STATS[stat].needsWord === true) {
    return word !== undefined ? { stat, window, direction, word } : null;
  }
  return word === undefined ? { stat, window, direction } : null;
};

/**
 * The one id for a judge. A stat the window does not change always gets
 * "week", and the three original combinations keep their original ids, so a
 * legacy pitch, a curated rivalry and a structured pitch for the same thing
 * are the same id.
 */
export const metricIdFor = (judge: Judge): MetricId => {
  const window: Window = STATS[judge.stat].windowed ? judge.window : 'week';
  if (window === 'week' && judge.direction === 'more') {
    for (const legacy of ['topScore', 'buzz', 'size'] as const) {
      if (LEGACY_JUDGE[legacy].stat === judge.stat) {
        return legacy;
      }
    }
  }
  // A word stat without a word gives an id that parseMetricId rejects.
  const word = STATS[judge.stat].needsWord === true && judge.word ? `:${judge.word.toLowerCase()}` : '';
  return `${judge.stat}:${window}:${judge.direction}${word}`;
};

/** An id in its one canonical form, or null when it is not a known metric. */
export const canonicalMetricId = (raw: string): MetricId | null => {
  const judge = parseMetricId(raw);
  return judge ? metricIdFor(judge) : null;
};

/** The top-posts window a metric reads. Stats the window ignores use "week". */
export const windowOfMetric = (id: MetricId): Window => parseMetricId(id)?.window ?? 'week';

/** Whether the stat needs the community to have posts in the window. */
export const needsPosts = (judge: Judge): boolean => STATS[judge.stat].windowed;

/** The question, unit and short name for any known metric id. */
export const infoFor = (id: MetricId): MetricInfo | null => {
  if (isLegacyMetric(id)) {
    return METRIC_INFO[id];
  }
  const judge = parseMetricId(id);
  if (!judge) {
    return null;
  }
  const def = STATS[judge.stat];
  const word = judge.word ?? '';
  return {
    question: def.question(WINDOW_INFO[judge.window].phrase, judge.direction, word),
    unit: typeof def.unit === 'function' ? def.unit(word) : def.unit,
    keyword: def.label.toLowerCase(),
    short: describeJudge(judge),
  };
};

/**
 * "Average comments · past month · lower wins". The line a pitch comment
 * carries. A word stat puts its word right after the name:
 * "Word count · pizza · past month · higher wins".
 */
export const describeJudge = (judge: Judge): string => {
  const def = STATS[judge.stat];
  const parts = [def.label];
  if (def.needsWord === true && judge.word) {
    parts.push(judge.word.toLowerCase());
  }
  if (def.windowed) {
    parts.push(WINDOW_INFO[judge.window].label);
  }
  parts.push(DIRECTION_LABEL[judge.direction]);
  return parts.join(' · ');
};

/**
 * Reads the text describeJudge writes back into a metric id. Null when it is
 * not that format. It is strict on purpose: a pitch must not be guessed.
 */
export const parseJudgeLabel = (text: string): MetricId | null => {
  const cleaned = text.replace(/^[\s|:·,;>*_-]+/, '').replace(/[\s*_]+$/, '');
  const parts = cleaned.split(/\s*[·|,;]\s*/).map((part) => part.trim().toLowerCase());
  const stat = STAT_ORDER.find((id) => STATS[id].label.toLowerCase() === parts[0]);
  if (!stat) {
    return null;
  }
  const rest = parts.slice(1);
  // A word stat has its word straight after the name, nowhere else.
  let word: string | undefined;
  if (STATS[stat].needsWord === true) {
    const first = rest.shift();
    if (first === undefined || !isWordShape(first)) {
      return null;
    }
    word = first;
  }
  let window: Window | null = null;
  let direction: Direction | null = null;
  for (const part of rest) {
    const w = WINDOW_OPTIONS.find((option) => option.label === part);
    const d = DIRECTION_OPTIONS.find((option) => option.label === part);
    if (w && window === null) {
      window = w.id;
    } else if (d && direction === null) {
      direction = d.id;
    } else {
      return null;
    }
  }
  // A label must say what it means. The app always writes the direction, and
  // the window for any stat that has one, so a label missing them is not read
  // as "past week" or "higher wins". The one exception is the bare name of a
  // stat that had an original keyword ("Top post score", "Total comments",
  // "Members"): that always meant week and higher wins, and still does.
  const bareOriginal = rest.length === 0 && Object.values(LEGACY_JUDGE).some((legacy) => legacy.stat === stat);
  if (!bareOriginal) {
    if (direction === null || (window === null && STATS[stat].windowed)) {
      return null;
    }
  }
  return metricIdFor({
    stat,
    window: window ?? 'week',
    direction: direction ?? 'more',
    ...(word !== undefined ? { word } : {}),
  });
};

/**
 * True when a line opens with a stat's name and the app's "·" separator, as
 * "Average comments · past month · lower wins" does. Such a line is trying to
 * be the structured format, so if parseJudgeLabel cannot read it the pitch is
 * dropped rather than guessed at from a keyword in it.
 */
export const isJudgeLabelLine = (line: string): boolean => {
  const [head, ...afterSeparator] = line.replace(/^[\s|:>*_-]+/, '').split(/[·|,;]/);
  const name = head?.replace(/^[\s*_]+|[\s*_.!]+$/g, '').toLowerCase();
  const isStatName = STAT_ORDER.some((id) => STATS[id].label.toLowerCase() === name);
  // A line that is only a stat's name ("Total comments") is the structured
  // format with its window and direction left out, so it is not guessed at either.
  return isStatName && (afterSeparator.length > 0 || (name?.includes(' ') ?? false));
};

/**
 * The number for one community, or null when it is missing: no member count,
 * no posts in the window, or too few posts for a "fewer" battle.
 */
export const statValue = (judge: Judge, input: StatInput): number | null => {
  const def = STATS[judge.stat];
  if (def.windowed) {
    const needed = judge.direction === 'fewer' ? MIN_POSTS_FOR_FEWER : 1;
    if (input.posts.length < needed) {
      return null;
    }
  }
  return def.calc(input, judge.word);
};

/** Who wins. Equal numbers are a draw. */
export const winnerFor = (judge: Judge, statA: number, statB: number): Side | 'draw' => {
  if (statA === statB) {
    return 'draw';
  }
  const aAhead = statA > statB;
  return aAhead === (judge.direction === 'more') ? 'A' : 'B';
};

/** The part of a battle that says how it is judged. */
type Judged = {
  metric: string;
  question?: string | undefined;
  unit?: string | undefined;
};

/**
 * The question for a battle. A battle built after this was added carries its
 * own, so it can never change under a player. Older ones fall back to the
 * registry, and a metric id nobody knows gets a neutral line, never a crash.
 */
export const questionOf = (battle: Judged): string =>
  battle.question ?? infoFor(battle.metric)?.question ?? 'Which community comes out ahead?';

/**
 * The question as a short headline for the feed card, e.g. "Whose #1 post this
 * week scores higher?". It never drops the stat, the window or the direction
 * ("fewer" must not read as "more"). An id this version cannot read, or a stat
 * with no short form, gets the full question.
 */
export const headlineOf = (battle: Judged): string => {
  const judge = parseMetricId(battle.metric);
  const make = judge ? STATS[judge.stat].headline : undefined;
  if (!judge || !make) {
    return questionOf(battle);
  }
  return make(WINDOW_HEADLINE[judge.window], judge.direction, judge.word ?? '');
};

/** What the number counts, with the same fallbacks as questionOf. */
export const unitOf = (battle: Judged): string =>
  battle.unit ?? infoFor(battle.metric)?.unit ?? 'points';

type Scaled = { value: number; suffix: string; decimals: number };

/** A number split into the value shown, its k/M suffix, and the decimals formatStat uses by default. */
const scaled = (n: number): Scaled => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) {
    return { value: n / 1_000_000, suffix: 'M', decimals: 1 };
  }
  if (abs >= 10_000) {
    return { value: n / 1000, suffix: 'k', decimals: 0 };
  }
  if (abs >= 1_000) {
    return { value: n / 1000, suffix: 'k', decimals: 1 };
  }
  // Averages come with one decimal; whole counts stay whole.
  return { value: n, suffix: '', decimals: Number.isInteger(n) ? 0 : 1 };
};

const render = ({ value, suffix }: Scaled, decimals: number): string => {
  const text =
    decimals === 0 ? String(Math.round(value)) : value.toFixed(decimals).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `${text}${suffix}`;
};

/** 1234 -> "1.2k", 5600000 -> "5.6M", 4.6 -> "4.6". Small whole numbers are left alone. */
export const formatStat = (n: number): string => {
  const parts = scaled(n);
  return render(parts, parts.decimals);
};

/**
 * Two numbers shown side by side. Each reads as formatStat does, unless that
 * would make two different numbers look equal (1.23M and 1.24M are both "1.2M"):
 * then both get more digits, only as many as it takes to tell them apart.
 */
export const formatPair = (a: number, b: number): [string, string] => {
  const partsA = scaled(a);
  const partsB = scaled(b);
  const plain: [string, string] = [render(partsA, partsA.decimals), render(partsB, partsB.decimals)];
  if (a === b || plain[0] !== plain[1]) {
    return plain;
  }
  for (let decimals = Math.max(partsA.decimals, partsB.decimals) + 1; decimals <= 6; decimals += 1) {
    const x = render(partsA, decimals);
    const y = render(partsB, decimals);
    if (x !== y) {
      return [x, y];
    }
  }
  return plain;
};

/** The side a name belongs to, for display. */
export const nameOf = (battle: { a: string; b: string }, side: Side): string =>
  side === 'A' ? battle.a : battle.b;
