// The daily alignment chart: one community, a 3x3 grid, and wherever the crowd
// puts it. There is no right answer, so it never touches the score. Pure logic.

import type { Battle } from './game';
import { MIN_PLAYERS_FOR_RECAP, earlyNote } from './game';

type Axis = [string, string, string];

export type ChartPrompt = {
  columns: Axis;
  rows: Axis;
  /** What the middle square is called, when "column row" reads badly. */
  centre?: string;
};

export const CHART_PROMPTS: ChartPrompt[] = [
  {
    columns: ['Lawful', 'Neutral', 'Chaotic'],
    rows: ['Good', 'Neutral', 'Evil'],
    centre: 'True neutral',
  },
  {
    columns: ['Wholesome', 'Mixed', 'Unhinged'],
    rows: ['Experts', 'Regulars', 'Lurkers'],
  },
  {
    columns: ['Calm', 'Opinionated', 'Feral'],
    rows: ['Helpers', 'Jokers', 'Debaters'],
  },
  {
    columns: ['Serious', 'Half-serious', 'Unserious'],
    rows: ['Scholars', 'Hobbyists', 'Gremlins'],
  },
];

export const CHART_CELLS = 9;

/** Curated communities about a country: not something to label for laughs. */
const OFF_THE_CHART = new Set(['kenya', 'nigeria']);

export type ChartSubject = ChartPrompt & { community: string; icon?: string };

export type Chart = ChartSubject & {
  /** The square this player chose, 0-8 reading left to right, or null. */
  mine: number | null;
  /** Votes per square. Held back until this player has placed theirs. */
  counts: number[] | null;
  voters: number;
};

/**
 * Today's community and axes. Only curated rivalries qualify: a front-page or
 * pitched community is one nobody here has vetted for being labelled. Returns
 * null on the rare day with no curated community to use.
 */
export const chartSubject = (
  day: number,
  battles: Battle[]
): ChartSubject | null => {
  const names = battles
    .filter((b) => b.kind === 'rivalry')
    .flatMap((b) => [
      { community: b.a, icon: b.iconA },
      { community: b.b, icon: b.iconB },
    ])
    .filter((c) => !OFF_THE_CHART.has(c.community.toLowerCase()));
  const pick = names[Math.abs(day) % names.length];
  const prompt = CHART_PROMPTS[Math.abs(day) % CHART_PROMPTS.length];
  if (!pick || !prompt) {
    return null;
  }
  return {
    ...prompt,
    community: pick.community,
    ...(pick.icon ? { icon: pick.icon } : {}),
  };
};

export const isCell = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value < CHART_CELLS;

/** "Chaotic good", "True neutral", "Feral helpers". */
export const cellLabel = (prompt: ChartPrompt, cell: number): string => {
  if (cell === 4 && prompt.centre) {
    return prompt.centre;
  }
  const column = prompt.columns[cell % 3] ?? '';
  const row = prompt.rows[Math.floor(cell / 3)] ?? '';
  return `${column} ${row.toLowerCase()}`;
};

/** Whole percent of votes in each square. */
export const cellShares = (counts: number[]): number[] => {
  const total = counts.reduce((sum, n) => sum + n, 0);
  return counts.map((n) => (total === 0 ? 0 : Math.round((n / total) * 100)));
};

/** The squares holding the most votes. Empty when nobody has voted. */
export const topCells = (counts: number[]): number[] => {
  const most = Math.max(0, ...counts);
  return most === 0 ? [] : counts.flatMap((n, i) => (n === most ? [i] : []));
};

/** One line under the revealed chart. */
export const chartVerdict = (chart: Chart): string => {
  const counts = chart.counts ?? [];
  if (chart.voters <= 1) {
    return "You're the first to place it. Check back as others weigh in.";
  }
  const [first, second, third] = topCells(counts);
  const early = earlyNote(chart.voters);
  if (first === undefined || third !== undefined) {
    return `No square is ahead yet${early}.`;
  }
  if (second !== undefined) {
    return `Tied between ${cellLabel(chart, first)} and ${cellLabel(chart, second)}${early}.`;
  }
  return `The top square is ${cellLabel(chart, first)}, with ${cellShares(counts)[first]}%${early}.`;
};

/** The line a result comment carries once the player has placed theirs. */
export const chartLine = (chart: Chart | null): string =>
  chart && chart.mine !== null
    ? `Alignment chart: I put r/${chart.community} in **${cellLabel(chart, chart.mine)}**.`
    : '';

/** The recap's chart line, or null when too few voted or nothing leads. */
export const chartRecapLine = (
  subject: ChartSubject,
  counts: number[]
): string | null => {
  const voters = counts.reduce((sum, n) => sum + n, 0);
  const [first, second] = topCells(counts);
  if (
    voters < MIN_PLAYERS_FOR_RECAP ||
    first === undefined ||
    second !== undefined
  ) {
    return null;
  }
  return `**Alignment chart:** r/${subject.community} landed in ${cellLabel(subject, first)}, with ${cellShares(counts)[first]}% of ${voters} votes${earlyNote(voters)}. Disagree below.`;
};
