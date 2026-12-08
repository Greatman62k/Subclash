import { CROWD_POINTS, POINTS_PER_BATTLE, isPerfectDay, rankFor, titlesFor, xpForDay } from '../shared/game';
import type { Battle, DayTitleId, MyResult, PitchStats, PitchStatus, Side, StandingBeat, StreakInfo, XpState, YesterdayStanding } from '../shared/game';
import { NETWORK_MESSAGE, TIMEOUT_MESSAGE } from './errors';

/**
 * A message a player can read. A request that got no answer says so in plain
 * words instead of the browser's own text ("Failed to fetch", "Load failed").
 */
export const errorMessage = (e: unknown): string => {
  if (!(e instanceof Error)) return 'Something went wrong. Try again.';
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return TIMEOUT_MESSAGE;
  if (e instanceof TypeError) return NETWORK_MESSAGE;
  return e.message;
};

export type Badge = { days: number; name: string };

export const BADGES: Badge[] = [
  { days: 3, name: 'Regular' },
  { days: 7, name: 'Loyal' },
  { days: 14, name: 'Legend' },
];

export const nextBadge = (streak: number): Badge | null =>
  BADGES.find((b) => b.days > streak) ?? null;

/**
 * The streak badge worth chasing before today's first pick, or null once all
 * three are earned. Playing today counts, so a streak one short of a badge
 * says today earns it. Titles (Oracle and the rest) have their own chase line.
 */
export const badgeHintLine = ({ count, atRisk }: StreakInfo): string | null => {
  const goal = nextBadge(count);
  const left = goal ? goal.days - count : 0;
  if (atRisk) {
    const days = `${count}-day streak on the line.`;
    if (!goal) return days;
    return left === 1 ? `${days} Play today to earn ${goal.name}.` : `${days} ${left} more for ${goal.name}.`;
  }
  if (!goal) return null;
  if (left === 1) return `Play today to earn ${goal.name}.`;
  return count === 0
    ? `Play ${goal.days} days in a row for ${goal.name}.`
    : `${left} more days in a row for ${goal.name}.`;
};

/** The note for the player whose own pitch made today's lineup. */
export const pitchLiveLine = (battle: Pick<Battle, 'a' | 'b'>, closed: boolean): string =>
  closed
    ? `Your pitch ran in this edition: ${battle.a} vs ${battle.b}.`
    : `Your pitch is live today: ${battle.a} vs ${battle.b}.`;

export type Persona = {
  name: string;
  blurb: string;
  /** A day title this persona already says, so the share card does not repeat it. */
  covers?: DayTitleId;
};

/** A shareable label for how the player played, based on their picks. */
export const personaFor = (mine: MyResult): Persona => {
  const battles = mine.battles;
  const calls = battles.filter((b) => b.correct).length;
  // Each battle's crowd read as a share of the most it could pay (the Showdown pays double).
  const crowdShare =
    battles.length === 0
      ? 0
      : battles.reduce((sum, b) => sum + b.crowdPoints / (b.max * (CROWD_POINTS / POINTS_PER_BATTLE)), 0) /
        battles.length;
  // Backing a community the crowd majority didn't.
  const lone = battles.filter(
    (b) => b.players >= 3 && (b.crowdA > 50 ? 'A' : 'B') !== b.pick
  ).length;

  // A perfect day is the Oracle title, defined once in `titlesFor`. The card's
  // headline is that title, and `covers` stops the card listing it again.
  const oracle = titlesFor(mine).find((t) => t.id === 'oracle');
  if (oracle) {
    return {
      name: oracle.name,
      blurb: 'Every winner called. You know these crowds cold.',
      covers: oracle.id,
    };
  }
  if (crowdShare >= 0.8) {
    return {
      name: 'Room Reader',
      blurb: 'You read the room better than the room reads itself.',
    };
  }
  if (lone >= 2) {
    return {
      name: 'Dissenter',
      blurb: 'You back the underdog even when the whole thread disagrees.',
    };
  }
  if (calls === 0) {
    return {
      name: 'Wrong-Footed',
      blurb: 'Today surprised you. It surprises everyone.',
    };
  }
  return {
    name: 'Fence Sitter',
    blurb: 'A few hits, a few misses, and opinions on all of it.',
  };
};

/** Side colours: A is green, B is red. Read from the CSS variables so there is one palette; both sides are always labelled by name and position. */
export const sideColor = (side: Side): string =>
  side === 'A' ? 'var(--side-a)' : 'var(--side-b)';

/** A stable hue for a community's badge, from its name. */
export const hueFor = (name: string): number => {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) % 360;
  }
  return h;
};

// --- Comment preview ----------------------------------------------------

/** A run of text inside a previewed comment. */
export type PreviewSpan = { text: string; bold: boolean };

/** One block of a previewed comment: a paragraph or a quoted line. */
export type PreviewBlock = { quote: boolean; spans: PreviewSpan[] };

/** Splits `**bold**` runs out of one line. An unmatched `**` stays as typed. */
export const boldSpans = (line: string): PreviewSpan[] => {
  const spans: PreviewSpan[] = [];
  const bold = /\*\*(.+?)\*\*/g;
  let from = 0;
  for (const match of line.matchAll(bold)) {
    if (match.index > from) {
      spans.push({ text: line.slice(from, match.index), bold: false });
    }
    spans.push({ text: match[1] ?? '', bold: true });
    from = match.index + match[0].length;
  }
  if (from < line.length) {
    spans.push({ text: line.slice(from), bold: false });
  }
  return spans;
};

/**
 * Reads the markdown the app posts as a comment into the few shapes it uses
 * (paragraphs, `> ` quotes, `**bold**`), so the preview can show what readers
 * will see instead of the raw asterisks. The posted text itself is unchanged.
 */
export const previewBlocks = (markdown: string): PreviewBlock[] =>
  markdown
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0)
    .map((chunk) => {
      const quote = chunk.startsWith('>');
      const text = quote ? chunk.replace(/^>+\s?/gm, '') : chunk;
      return { quote, spans: boldSpans(text) };
    });

// --- Ask screen -----------------------------------------------------------

/** Longest community name written out on the lock button; longer ones are cut with an ellipsis. */
export const LOCK_NAME_MAX = 16;

/**
 * The share of the crowd the player expects to back the community they picked.
 * `guessA` is always the share backing A, so a pick for B flips it.
 */
export const shareBehindPick = (side: Side, guessA: number): number =>
  side === 'A' ? guessA : 100 - guessA;

/**
 * The commit button's words. It says what is being decided: "Lock in cats at 62%"
 * (picked cats, expects 62% of the crowd to back them). Before both halves of the
 * pick exist it says which one is missing.
 */
export const lockLabel = (
  name: string,
  side: Side | null,
  guessA: number | null
): string => {
  if (side === null) return 'Pick a side first';
  if (guessA === null) return 'Now guess the crowd';
  const short =
    name.length > LOCK_NAME_MAX ? `${name.slice(0, LOCK_NAME_MAX - 1)}…` : name;
  return `Lock in ${short} at ${shareBehindPick(side, guessA)}%`;
};

// --- Splash ---------------------------------------------------------------

/**
 * "Rank 3 · Contender" for a player who has played before, or null for a new
 * one (nothing banked and nothing played today, so there is no rank to show yet).
 * Today's XP counts once the player has played and the edition is not banked yet,
 * the same way the result screen's bar adds it.
 */
export const rankLine = (xp: XpState | null, mine: MyResult | null): string | null => {
  if (!xp) return null;
  const gain =
    mine && !xp.counted
      ? xpForDay({ total: mine.total, streak: mine.streak, perfect: isPerfectDay(mine) })
      : 0;
  const total = xp.banked + gain;
  if (total <= 0) return null;
  const rank = rankFor(total);
  return `Rank ${rank.level} · ${rank.name}`;
};

// --- Closed edition -------------------------------------------------------

/**
 * When the next clash goes up, in the player's own time: "today at 5:00 PM", or
 * "tomorrow at 5:00 PM" when that is not today where they are.
 */
export const formatLocalTime = (at: Date, now: Date): string => {
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = at.toDateString() === now.toDateString() ? 'today' : 'tomorrow';
  return `${day} at ${time}`;
};

// --- Standing among all players --------------------------------------------

/**
 * "You beat 72% of 41 players", or "Best score of the day" for the one clear top
 * score. Null when the score beat no one: a number that only says "last" is not
 * a reason to come back, and the score card already shows the points.
 */
export const beatLine = (beat: StandingBeat | null): string | null => {
  if (!beat) return null;
  if (beat.top) return `Best score of the day, out of ${beat.players} players`;
  if (beat.percent <= 0) return null;
  return `You beat ${beat.percent}% of ${beat.players} players`;
};

/** The splash's reason to come back: "Yesterday 270/300 · you beat 72% of players". */
export const yesterdayLine = (y: YesterdayStanding | null): string | null => {
  const beat = y ? beatLine(y.beat) : null;
  if (!y || !beat) return null;
  const short = y.beat.top ? 'best score of the day' : `you beat ${y.beat.percent}% of players`;
  return `Yesterday: ${y.total}/${y.maxTotal} · ${short}`;
};

/** What the pitch card says about the pitch a player sent. */
export const pitchStatusText = (pitch: PitchStatus | null, closed: boolean): { picked: boolean; title: string; body: string } => {
  if (pitch?.ranIn != null) {
    const bonus = pitch.bonusXp > 0 ? ` +${pitch.bonusXp} XP banked.` : '';
    return { picked: true, title: 'Your pitch was picked!', body: `It ran as a battle in edition #${pitch.ranIn}.${bonus}` };
  }
  if (pitch?.decided) {
    return {
      picked: false,
      title: 'Pitch sent',
      body: 'Not picked for the next edition. One approved pitch runs each day, best upvoted first, so try again.',
    };
  }
  if (closed) {
    return {
      picked: false,
      title: 'Pitch sent',
      body: 'The next edition picks one approved pitch, best upvoted first. Waiting on that.',
    };
  }
  return {
    picked: false,
    title: 'Pitch sent',
    body: 'A moderator must approve it. One approved pitch runs each day, best upvoted first, so share your comment.',
  };
};

const bare = (id: string): string => id.replace(/^t[0-9]_/, '');

/** A link to one comment, or to a post when no comment id is given. */
export const redditUrl = (subreddit: string, postId: string, commentId?: string): string => {
  const base = subreddit ? `https://www.reddit.com/r/${subreddit}/comments/${bare(postId)}/` : `https://www.reddit.com/comments/${bare(postId)}/`;
  return commentId ? `${base}_/${bare(commentId)}/` : base;
};

/** A player's pitch record, or null before they have sent one. */
export const pitchRecordLine = ({ pitched, picked }: PitchStats): string | null =>
  pitched <= 0 && picked <= 0 ? null : `Your pitches: ${pitched} sent, ${picked} picked.`;
