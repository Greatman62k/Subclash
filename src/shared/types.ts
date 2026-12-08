// SubClash: the shared data shapes sent between server and client.

import type { Chart } from './chart';

/** The three original metric ids. Curated rivalries and older posts use these. */
export type Metric = 'topScore' | 'buzz' | 'size';

/**
 * What a battle is judged on, as one string. Either one of the three original
 * ids, or `stat:window:direction` such as `avgComments:month:fewer`. A stat
 * that counts a word carries it as a fourth part: `wordCount:month:more:pizza`.
 * See ./metrics.ts for the registry that reads it.
 */
export type MetricId = string;

/** The stats a battle can be judged on. Every value comes from the Reddit API. */
export type StatId =
  | 'bestPost'
  | 'totalScore'
  | 'avgScore'
  | 'mostDiscussed'
  | 'totalComments'
  | 'avgComments'
  | 'members'
  | 'wordCount'
  | 'newestPost'
  | 'oldestPost'
  | 'communityAge'
  | 'activeUsers';

/**
 * Reddit top-posts windows. An hour is often empty, so a pitch on it can be
 * quiet by the time it is built; the pitch check and the ranked fallback cover that.
 */
export type Window = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';

/** Which side of the stat wins: the community with more, or with fewer. */
export type Direction = 'more' | 'fewer';

/** `word` is only for a stat that counts a word, and is lowercase letters and digits. */
export type Judge = { stat: StatId; window: Window; direction: Direction; word?: string };

export type Side = 'A' | 'B';

export type MetricInfo = {
  /** The question shown to the player. */
  question: string;
  /** What the number counts. */
  unit: string;
  /** The word used in a pitch comment, so a pitch round-trips through parsePitch. */
  keyword: string;
  /** Short name for the stat. */
  short: string;
};

/**
 * Where a battle came from: a curated rivalry, a face-off between two
 * communities discovered on Reddit's front page that day, or a community pitch.
 */
export type BattleKind = 'rivalry' | 'trending' | 'pitch';

/** A battle as the player sees it before playing. Names have no "r/" prefix. */
export type Battle = {
  a: string;
  b: string;
  metric: MetricId;
  /**
   * The question and unit as they were when the battle was built. Absent on
   * posts made before they were stored; use questionOf / unitOf to read them.
   */
  question?: string;
  unit?: string;
  /** Reddit username of the community member who pitched this battle. */
  author?: string;
  kind?: BattleKind;
  /** One line of context (the feud, the front-page moment). Never a stat. */
  lore?: string;
  /** Community icon URLs, when Reddit has one. The client falls back to a letter. */
  iconA?: string;
  iconB?: string;
};

/** A real post, pulled from the Reddit API, shown as evidence in the reveal. */
export type PostRef = {
  title: string;
  score: number;
  comments: number;
  url: string;
};

/** What the player locked in for one battle. */
export type Pick = {
  /** The community I think wins on the stat. */
  side: Side;
  /** How many players (0-100 percent) I think will back community A. */
  guessA: number;
};

export type BattleResult = Battle & {
  pick: Side;
  guessA: number;
  statA: number;
  statB: number;
  winner: Side | 'draw';
  correct: boolean;
  /** Percent of players backing A right now (blended with the curator's seed). */
  crowdA: number;
  /** Crowd percentage used for this player's score, excluding their own pick. */
  scoreCrowdA: number;
  backersA: number;
  backersB: number;
  players: number;
  topA: PostRef | null;
  topB: PostRef | null;
  callPoints: number;
  crowdPoints: number;
  points: number;
  /** The most this battle could pay: 100, or double that for the Showdown. */
  max: number;
  /** True for the Showdown, the last battle of a day that scores it double. */
  showdown: boolean;
  /** True when the crowd majority backed the community that lost. */
  upset: boolean;
};

export type MyResult = {
  total: number;
  /** The most the day could pay, which the score is out of (300, or 400 with a Showdown). */
  maxTotal: number;
  streak: number;
  battles: BattleResult[];
  /** Index of the battle where the crowd got it wrong, or null. */
  upset: number | null;
  /** Index of the battle with the closest crowd split, or null. */
  fight: number | null;
};

export type LastRecap = {
  a: string;
  b: string;
  winner: Side | 'draw';
  /** Percent of players who backed A. */
  leanA: number;
  players: number;
};

/** One community's record in the all-time war. */
export type WarEntry = {
  name: string;
  icon?: string;
  wins: number;
  losses: number;
};

/** One hot take lifted from a comment on today's post. */
export type Take = {
  id: string;
  author: string;
  text: string;
  score: number;
  /** Absolute link to the comment, so a player can reply or upvote it. */
  url: string;
};

/** A personal best the player just broke. Only ever set on the response to their play. */
export type BestKind = 'day' | 'streak';

/** A player's all-time bests, kept per user. `broke` is only filled right after they play. */
export type Bests = {
  /** Highest total in a day, as scored when they played. */
  day: number;
  /** Longest run of days in a row. */
  streak: number;
  /** Days on which every winner was called. */
  perfect: number;
  broke: BestKind[];
};

/** The player's running streak, before they have played today. */
export type StreakInfo = {
  count: number;
  /** True when they played yesterday and haven't played today yet. */
  atRisk: boolean;
};

/** A player's lifetime XP, which the server banks when an edition is finalized. */
export type XpState = {
  /** XP banked from finalized editions. Already includes this edition once `counted` is true. */
  banked: number;
  /** True once this edition's XP is inside `banked`, so the bar must not add it a second time. */
  counted: boolean;
};

/**
 * How one battle ended, for someone who is only looking at a closed edition
 * they never played. Aggregate only: no usernames, no individual picks.
 */
export type BattleOutcome = {
  winner: Side | 'draw';
  /** Percent of players who backed A. */
  leanA: number;
  players: number;
};

/**
 * Where a finished day's score stands among everyone who played it. Counts
 * only: it holds no usernames and no one else's score.
 */
export type StandingBeat = {
  /** Percent of the other players this score beat (a strictly lower total). */
  percent: number;
  /** How many players finished the day. */
  players: number;
  /** True when every other player scored lower: the best score of the day. */
  top: boolean;
};

/** Yesterday's day for a returning player, shown on the splash as a reason to come back. */
export type YesterdayStanding = {
  edition: number;
  total: number;
  maxTotal: number;
  beat: StandingBeat;
};

/** A player's pitch record: how many they sent, and how many ran as a battle. */
export type PitchStats = {
  pitched: number;
  picked: number;
};

/** What became of the pitch this player sent from this post. */
export type PitchStatus = {
  /** The Reddit id of the pitch comment, as stored (with its prefix). */
  commentId: string;
  /** The edition number the pitch ran in, once a moderator approved it and it was built into a battle. */
  ranIn: number | null;
  /** The post of that edition, for a link. */
  ranPostId: string | null;
  /**
   * True once the next edition exists, so the pitch has been considered: if
   * `ranIn` is still null by then, it was not the one picked. Only one approved
   * pitch runs a day, so most approved pitches end up here too.
   */
  decided: boolean;
  /**
   * The bonus XP banked when this pitch was picked; 0 when it was not picked, or
   * was picked before the bonus existed or without it being recorded. Lets the
   * card claim only XP the player really got.
   */
  bonusXp: number;
};

/**
 * The small reply used to refresh a finished player's still-open result.
 * It deliberately contains no recap, war, XP, pitch or social data. Chart
 * counts are only present for a player who has already placed a chart vote.
 */
export type LiveState =
  | { postId: string; closed: true }
  | {
      postId: string;
      closed: false;
      players: number;
      mine: MyResult | null;
      chartCounts: number[] | null;
    };

export type GameState = {
  postId: string;
  username: string;
  /** Whether this edition accepts new plays, chart votes and pitches. */
  closed: boolean;
  /** Moderator-created isolated test edition; never affects lifetime records. */
  test: boolean;
  dayNumber: number;
  battles: Battle[];
  players: number;
  mine: MyResult | null;
  /** True once this player has pitched a battle for tomorrow. */
  pitched: boolean;
  /** Which of today's battles this player pitched (an earlier day's pitch that was picked), or null. */
  yourPitch: number | null;
  /** The pitch this player sent from this post and what became of it, or null if they sent none. */
  pitch: PitchStatus | null;
  /** This player's pitch record. Zeros for a player with none, and on a failed read. */
  pitchStats: PitchStats;
  /** True once this player's result comment is posted, so a reload does not offer to post it again. */
  posted: boolean;
  /** The subreddit this post lives in, without "r/". Empty if unknown. */
  subreddit: string;
  last: LastRecap | null;
  war: WarEntry[];
  /** Top hot takes from today's thread. Only filled in once the player has played. */
  takes: Take[];
  /** Today's alignment chart. Only filled in once the player has played. */
  chart: Chart | null;
  streak: StreakInfo;
  bests: Bests;
  /** Null on a test edition, before the player has played, or if the read failed. */
  xp: XpState | null;
  /**
   * How each battle ended, in battle order. Only filled for a closed edition the
   * player never played (a player who did play has `mine`); null otherwise.
   */
  outcome: BattleOutcome[] | null;
  /**
   * Where the player's finished day stands among all players. Only once the
   * edition is closed and finalized and enough people played; null otherwise.
   */
  beat: StandingBeat | null;
};

/** Small payload for the inline splash; deliberately excludes charts, standings and comments. */
export type SplashState = {
  postId: string;
  closed: boolean;
  dayNumber: number;
  battles: Battle[];
  players: number;
  mine: MyResult | null;
  subreddit: string;
  last: LastRecap | null;
  streak: StreakInfo;
  /** Which of today's battles this player pitched, or null. Worked out on the server so the splash never holds a username. */
  yourPitch: number | null;
  /** Banked XP, so the splash can show a returning player's rank. Null on a test edition, for a logged-out player, or if the read failed. */
  xp: XpState | null;
  /** Yesterday's finished day, for a player who has not played today. Null when there is nothing to show. */
  yesterday: YesterdayStanding | null;
};

export type ChartRequest = {
  /** The square chosen, 0-8 reading left to right, top to bottom. */
  cell: number;
};

export type PlayRequest = {
  picks: Pick[];
};

export type CommentRequest = {
  /** The player's own one-line hot take, added to their result comment. */
  take?: string;
};

export type PitchRequest = {
  a: string;
  b: string;
  metric: MetricId;
};

export type ErrorBody = {
  status: 'error';
  message: string;
};

export type Pitch = { a: string; b: string; metric: MetricId };

export type VerdictTone = 'great' | 'good' | 'miss';

export type Verdict = { label: string; tone: VerdictTone };

/**
 * A "so close" line for a result that just missed something: a Bullseye by a
 * few points, or a winner call lost on a crowd that was split down the middle.
 */
export type NearMiss = { kind: 'bullseye' | 'coinflip'; text: string };

export type DayTitleId = 'oracle' | 'whisperer' | 'contrarian';

/**
 * A title earned by one day's play. Worked out from the day's results each
 * time it is shown, never stored, so it lives and expires with the results.
 */
export type DayTitle = { id: DayTitleId; name: string; why: string };

/** Why a community can't be pitched. */
export type CommunityReason = 'not_found' | 'private' | 'nsfw';

/** The answer to "can this community fight?" for one typed name. */
export type CommunityCheck = {
  status: 'success';
  /** The name as Reddit spells it. */
  name: string;
  ok: boolean;
  reason?: CommunityReason;
};
