import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  LAUNCH_DATE_UTC,
  policyLinks,
  cardText,
  earlyNote,
  lastFightLine,
  dateForEdition,
  formatEditionDate,
  CROWD_POINTS,
  CALL_POINTS,
  MAX_TOTAL,
  clampPercent,
  cleanPitch,
  ownPitchIndex,
  cleanSubName,
  questionOf,
  unitOf,
  winnerOfBattle,
  METRIC_INFO,
  parseMetricId,
  metricIdFor,
  canonicalMetricId,
  parseJudgeLabel,
  describeJudge,
  statValue,
  winnerFor,
  infoFor,
  windowOfMetric,
  STAT_OPTIONS,
  WINDOW_OPTIONS,
  DIRECTION_OPTIONS,
  MIN_POSTS_FOR_FEWER,
  cleanTake,
  extractTake,
  RESULT_MARK,
  closestSplit,
  crowdPercent,
  crowdPercentExcludingPick,
  streakAfterPlay,
  gameDayFor,
  EARLY_READ_PLAYERS,
  seedWeight,
  dayNumberFor,
  editionFor,
  formatPitch,
  formatCountdown,
  formatStat,
  formatPair,
  msUntilNextClash,
  nextClashAt,
  chaseLine,
  isUpset,
  parsePitch,
  scoreCall,
  scoreCrowd,
  readMiss,
  shareText,
  TAKE_MAX,
  winnerOf,
} from './game.js';
import type { BattleResult, MyResult } from './game.js';

describe('dayNumberFor', () => {
  it('returns 0 for the launch date, at any UTC time', () => {
    assert.strictEqual(dayNumberFor(new Date('2026-12-04T00:00:00Z')), 0);
    assert.strictEqual(dayNumberFor(new Date('2026-12-04T23:59:59Z')), 0);
  });

  it('counts whole UTC days after launch', () => {
    assert.strictEqual(dayNumberFor(new Date('2026-12-05T00:00:00Z')), 1);
    assert.strictEqual(dayNumberFor(new Date('2026-12-11T12:00:00Z')), 7);
  });

  it('goes negative before launch and editions never drop below #1', () => {
    assert.strictEqual(dayNumberFor(new Date('2026-12-03T12:00:00Z')), -1);
    assert.strictEqual(editionFor(-1), 1);
    assert.strictEqual(editionFor(0), 1);
    assert.strictEqual(editionFor(6), 7);
  });
});

describe('gameDayFor', () => {
  it('rolls the edition at exactly 14:00 UTC', () => {
    assert.strictEqual(gameDayFor(new Date('2026-12-04T13:59:59Z')), -1);
    assert.strictEqual(gameDayFor(new Date('2026-12-04T14:00:00Z')), 0);
    assert.strictEqual(gameDayFor(new Date('2026-12-05T13:59:59Z')), 0);
    assert.strictEqual(gameDayFor(new Date('2026-12-05T14:00:00Z')), 1);
  });
});

describe('streakAfterPlay', () => {
  it('starts, continues and resets the streak at the proper day boundary', () => {
    assert.deepStrictEqual(streakAfterPlay(null, 0, 4), { last: 4, count: 1 });
    assert.deepStrictEqual(streakAfterPlay(4, 2, 5), { last: 5, count: 3 });
    assert.deepStrictEqual(streakAfterPlay(2, 5, 5), { last: 5, count: 1 });
  });

  it('never lets an old edition overwrite the newer streak', () => {
    assert.deepStrictEqual(streakAfterPlay(10, 7, 8), { last: 10, count: 7 });
    assert.deepStrictEqual(streakAfterPlay(8, 2, 8), { last: 8, count: 2 });
  });
});

describe('winnerOf and scoreCall', () => {
  it('picks the bigger number and calls equal numbers a draw', () => {
    assert.strictEqual(winnerOf(10, 5), 'A');
    assert.strictEqual(winnerOf(5, 10), 'B');
    assert.strictEqual(winnerOf(7, 7), 'draw');
  });

  it('pays the call only for the winner, and everyone on a draw', () => {
    assert.strictEqual(scoreCall('A', 'A'), CALL_POINTS);
    assert.strictEqual(scoreCall('B', 'A'), 0);
    assert.strictEqual(scoreCall('B', 'draw'), CALL_POINTS);
  });
});

describe('crowd math', () => {
  it('scores a perfect read at full points and fades to zero', () => {
    assert.strictEqual(scoreCrowd(60, 60), CROWD_POINTS);
    assert.strictEqual(scoreCrowd(60, 70), 48);
    assert.strictEqual(scoreCrowd(0, 50), 0);
    assert.strictEqual(scoreCrowd(0, 100), 0);
  });

  it('keeps a full day inside the maximum', () => {
    assert.strictEqual(MAX_TOTAL, 300);
  });

  it('blends the seed with real backers and fades the seed out', () => {
    assert.strictEqual(crowdPercent(0, 0, 70), 70);
    // 3 players: the seed is down to 2.1 virtual votes, so 3 backers of A land
    // at (70 * 2.1 + 300) / 5.1.
    assert.ok(Math.abs(crowdPercent(3, 3, 70) - 87.647) < 0.01);
    // Everyone backs B: the crowd drifts from the seed towards 0.
    assert.ok(crowdPercent(0, 100, 70) < 1);
  });

  it('drops the seed entirely once the early read is over', () => {
    assert.strictEqual(seedWeight(0), 3);
    assert.strictEqual(seedWeight(EARLY_READ_PLAYERS), 0);
    assert.strictEqual(seedWeight(EARLY_READ_PLAYERS * 5), 0);
    // 10 players, 4 back A: exactly 40%, whatever the seed said.
    assert.strictEqual(crowdPercent(4, 10, 90), 40);
    assert.strictEqual(crowdPercent(4, 10, 5), 40);
  });

  it("grades crowd guesses against everyone except the player's own vote", () => {
    const withA = crowdPercentExcludingPick(1, 1, 'A', 80);
    const withB = crowdPercentExcludingPick(0, 1, 'B', 20);
    assert.strictEqual(withA, 80);
    assert.strictEqual(withB, 20);
    // Once real votes dominate, each player sees the other players' split.
    assert.strictEqual(crowdPercentExcludingPick(7, 10, 'A', 50), crowdPercent(6, 9, 50));
    assert.strictEqual(crowdPercentExcludingPick(7, 10, 'B', 50), crowdPercent(7, 9, 50));
  });

  it('clamps percentages', () => {
    assert.strictEqual(clampPercent(-5), 0);
    assert.strictEqual(clampPercent(140), 100);
  });
});

describe('closestSplit and isUpset', () => {
  it('needs enough players and prefers the tightest split', () => {
    assert.strictEqual(closestSplit([{ leanA: 50, players: 1 }]), null);
    assert.strictEqual(
      closestSplit([
        { leanA: 80, players: 10 },
        { leanA: 53, players: 10 },
        { leanA: 51, players: 2 },
      ]),
      1
    );
  });

  it('calls an upset only when a clear majority backed the loser', () => {
    assert.strictEqual(isUpset(80, 'B', 10), true);
    assert.strictEqual(isUpset(20, 'A', 10), true);
    assert.strictEqual(isUpset(80, 'A', 10), false);
    assert.strictEqual(isUpset(52, 'B', 10), false);
    assert.strictEqual(isUpset(80, 'B', 1), false);
    assert.strictEqual(isUpset(80, 'draw', 10), false);
  });
});

describe('formatStat', () => {
  it('abbreviates big numbers and leaves small ones alone', () => {
    assert.strictEqual(formatStat(842), '842');
    assert.strictEqual(formatStat(1234), '1.2k');
    assert.strictEqual(formatStat(2000), '2k');
    assert.strictEqual(formatStat(48200), '48k');
    assert.strictEqual(formatStat(5_600_000), '5.6M');
  });
});

describe('subreddit names and pitches', () => {
  it('accepts names with or without r/', () => {
    assert.strictEqual(cleanSubName('r/cats'), 'cats');
    assert.strictEqual(cleanSubName('/r/Dogs/'), 'Dogs');
    assert.strictEqual(cleanSubName(' AskReddit '), 'AskReddit');
  });

  it('rejects names Reddit would not allow', () => {
    assert.strictEqual(cleanSubName('ab'), null);
    assert.strictEqual(cleanSubName('has space'), null);
    assert.strictEqual(cleanSubName('way_too_long_for_a_subreddit'), null);
    assert.strictEqual(cleanSubName('r/bad-name'), null);
  });

  it('cleans a pitch and rejects self-fights and bad metrics', () => {
    assert.deepStrictEqual(cleanPitch({ a: 'r/cats', b: 'dogs', metric: 'size' }), {
      a: 'cats',
      b: 'dogs',
      metric: 'size',
    });
    assert.strictEqual(cleanPitch({ a: 'cats', b: 'CATS', metric: 'size' }), null);
    assert.strictEqual(cleanPitch({ a: 'cats', b: 'dogs', metric: 'vibes' }), null);
  });

  it('round-trips the app comment through parsePitch', () => {
    for (const metric of ['topScore', 'buzz', 'size'] as const) {
      const pitch = { a: 'cats', b: 'dogs', metric };
      assert.deepStrictEqual(parsePitch(formatPitch(pitch)), pitch);
    }
  });

  it('reads hand-typed pitches', () => {
    assert.deepStrictEqual(parsePitch('r/rust vs r/golang'), {
      a: 'rust',
      b: 'golang',
      metric: 'topScore',
    });
    assert.deepStrictEqual(parsePitch('/r/coffee VS. /r/tea | members'), {
      a: 'coffee',
      b: 'tea',
      metric: 'size',
    });
    assert.deepStrictEqual(parsePitch('r/nba versus r/soccer comments'), {
      a: 'nba',
      b: 'soccer',
      metric: 'buzz',
    });
  });

  it('ignores comments that are not pitches', () => {
    assert.strictEqual(parsePitch('great game today'), null);
    assert.strictEqual(parsePitch('r/cats vs r/cats'), null);
    assert.strictEqual(parsePitch('r/cats is better than r/dogs'), null);
  });
});

const battle = (over: Partial<BattleResult>): BattleResult => ({
  a: 'cats',
  b: 'dogs',
  metric: 'topScore',
  pick: 'A',
  guessA: 60,
  statA: 900,
  statB: 500,
  winner: 'A',
  correct: true,
  crowdA: 55,
  scoreCrowdA: 55,
  backersA: 6,
  backersB: 4,
  players: 10,
  topA: null,
  topB: null,
  callPoints: 40,
  crowdPoints: 56,
  points: 96,
  max: 100,
  showdown: false,
  upset: false,
  ...over,
});

const day = (battles: BattleResult[], extra: Partial<MyResult>): MyResult => ({
  total: battles.reduce((s, b) => s + b.points, 0),
  maxTotal: MAX_TOTAL,
  streak: 1,
  battles,
  upset: null,
  fight: null,
  ...extra,
});

describe('shareText', () => {
  it('leads with the score and one square per battle', () => {
    const text = shareText(
      3,
      day([battle({}), battle({ points: 40 }), battle({ points: 60 })], {})
    );
    assert.ok(text.includes('SubClash #3'));
    assert.match(text, /Rounds: \d+ · \d+ · \d+/);
    assert.doesNotMatch(text, /\p{Extended_Pictographic}/u);
    assert.ok(text.includes(`/${MAX_TOTAL}`));
  });

  it('features the upset matchup without spoiling the winner or the numbers', () => {
    const upset = battle({
      pick: 'A',
      winner: 'B',
      statA: 1200,
      statB: 48200,
      crowdA: 80,
      upset: true,
      correct: false,
      points: 20,
    });
    const text = shareText(1, day([upset, battle({}), battle({})], { upset: 0 }));
    assert.ok(text.includes(`r/${upset.a}`));
    assert.ok(text.includes(`r/${upset.b}`));
    assert.ok(!text.includes('48k'));
    assert.ok(!text.includes('1.2k'));
    assert.doesNotMatch(text, /\bbeat\b/);
  });

  it('falls back to the closest fight, then the opener', () => {
    const fight = shareText(
      1,
      day([battle({}), battle({ crowdA: 51 }), battle({})], { fight: 1 })
    );
    assert.ok(fight.includes('Closest fight'));
    assert.doesNotMatch(fight, /\d+\/\d+, |split|51|49/);
    const opener = shareText(1, day([battle({}), battle({}), battle({})], {}));
    assert.ok(opener.includes("Today's opener"));
  });
});

describe('hot takes', () => {
  it('cleanTake makes one trimmed line and caps the length', () => {
    assert.strictEqual(cleanTake('  vim\n\n  forever   '), 'vim forever');
    assert.strictEqual(cleanTake('   \n '), '');
    assert.strictEqual(cleanTake('short'), '');
    assert.strictEqual(cleanTake('12345'), '');
    assert.strictEqual(cleanTake('123456'), '123456');
    assert.strictEqual(cleanTake('x'.repeat(TAKE_MAX + 50)).length, TAKE_MAX);
  });

  it('shareText ends with the take as a quote, and is unchanged without one', () => {
    const mine = day([battle({}), battle({}), battle({})], {});
    const plain = shareText(2, mine);
    assert.strictEqual(shareText(2, mine, ''), plain);
    assert.strictEqual(shareText(2, mine, '   '), plain);
    const withTake = shareText(2, mine, 'tabs\nare   fine');
    assert.strictEqual(withTake, `${plain}\n\n> tabs are fine`);
  });

  it('the preview a player sees is the text that posts', () => {
    // The client previews shareText(edition, mine, rawTake); the server posts
    // shareText(edition, mine, cleanTake(rawTake)). They must agree.
    const mine = day([battle({}), battle({}), battle({})], {});
    const raw = '  messy\n take  ';
    assert.strictEqual(shareText(1, mine, raw), shareText(1, mine, cleanTake(raw)));
  });
});

describe('edition dates', () => {
  it('edition 1 is the launch date and each edition is one day later', () => {
    assert.strictEqual(
      dateForEdition(1).toISOString().slice(0, 10),
      LAUNCH_DATE_UTC
    );
    assert.strictEqual(
      dateForEdition(2).getTime() - dateForEdition(1).getTime(),
      24 * 60 * 60 * 1000
    );
  });

  it('matches dayNumberFor, so the splash shows the post\'s own day', () => {
    const day = 9;
    const date = dateForEdition(editionFor(day));
    assert.strictEqual(dayNumberFor(date), day);
  });

  it('formats as a short UTC date', () => {
    assert.strictEqual(formatEditionDate(1), 'Fri, Dec 4');
  });
});

describe('next clash countdown', () => {
  const HOUR = 60 * 60 * 1000;

  it('counts down to the same day before the post hour', () => {
    const now = new Date(Date.UTC(2026, 11, 5, 9, 30));
    assert.strictEqual(msUntilNextClash(now), 4.5 * HOUR);
  });

  it('rolls to tomorrow at and after the post hour', () => {
    assert.strictEqual(
      msUntilNextClash(new Date(Date.UTC(2026, 11, 5, 14, 0))),
      24 * HOUR
    );
    assert.strictEqual(
      msUntilNextClash(new Date(Date.UTC(2026, 11, 5, 20, 0))),
      18 * HOUR
    );
  });

  it('rolls over month ends', () => {
    const now = new Date(Date.UTC(2026, 11, 31, 15, 0));
    assert.strictEqual(msUntilNextClash(now), 23 * HOUR);
  });

  it('names the moment of the next clash, matching the countdown', () => {
    const before = new Date(Date.UTC(2026, 11, 5, 9, 30));
    assert.strictEqual(nextClashAt(before).toISOString(), '2026-12-05T14:00:00.000Z');
    const after = new Date(Date.UTC(2026, 11, 5, 14, 0));
    assert.strictEqual(nextClashAt(after).toISOString(), '2026-12-06T14:00:00.000Z');
    for (const now of [before, after]) {
      assert.strictEqual(nextClashAt(now).getTime() - now.getTime(), msUntilNextClash(now));
    }
  });

  it('formats hours and minutes', () => {
    assert.strictEqual(formatCountdown(5 * HOUR + 12 * 60_000), '5h 12m');
    assert.strictEqual(formatCountdown(12 * 60_000), '12m');
    assert.strictEqual(formatCountdown(20_000), 'under a minute');
  });
});

describe('extractTake', () => {
  const header = `${RESULT_MARK}7**: 200/300\n\nRounds: 92 · 60 · 48\n\nToday's opener.`;

  it('reads the quoted take out of a result comment', () => {
    assert.strictEqual(
      extractTake(`${header}\n\n> Cats win on vibes alone`),
      'Cats win on vibes alone'
    );
  });

  it('gives nothing for a result comment without a take', () => {
    assert.strictEqual(extractTake(header), null);
  });

  it('still recognises result comments posted under a previous app name', () => {
    assert.strictEqual(
      extractTake(`**ReddiClash #7**: 200/300\n\nRounds: 92 · 60 · 48\n\n> Cats win on vibes alone`),
      'Cats win on vibes alone'
    );
  });

  it('ignores plain comments, pitches and anything that is not a result comment', () => {
    assert.strictEqual(extractTake('  Dogs   win,\nfight me  '), null);
    assert.strictEqual(extractTake('> Dogs win, fight me'), null);
    assert.strictEqual(extractTake('r/cats vs r/dogs members'), null);
    assert.strictEqual(extractTake('see https://example.com now'), null);
  });

  it('drops a take that contains a link', () => {
    assert.strictEqual(
      extractTake(`${header}\n\n> read this https://example.com/x`),
      null
    );
    assert.strictEqual(
      extractTake(`${header}\n\n> read this at www.example.com`),
      null
    );
  });

  it('round-trips through shareText', () => {
    const mine: MyResult = {
      total: 210,
      maxTotal: 300,
      streak: 1,
      upset: null,
      fight: null,
      battles: [],
    };
    assert.strictEqual(
      extractTake(shareText(7, mine, 'Defend this in the comments')),
      'Defend this in the comments'
    );
    assert.strictEqual(extractTake(shareText(7, mine)), null);
  });
});

describe('early reads and the shareable card', () => {
  const last = { a: 'cats', b: 'dogs', winner: 'A' as const, leanA: 60 };

  it('labels a thin split and leaves a busy one alone', () => {
    assert.match(lastFightLine({ ...last, players: 1 }), /Early read from 1 player\./);
    assert.doesNotMatch(
      lastFightLine({ ...last, players: EARLY_READ_PLAYERS }),
      /Early read/
    );
    assert.strictEqual(earlyNote(EARLY_READ_PLAYERS - 1), ' (early read)');
    assert.strictEqual(earlyNote(EARLY_READ_PLAYERS), '');
  });

  it('shares scores without naming any community', () => {
    const mine = {
      total: 220,
      maxTotal: 300,
      streak: 1,
      upset: null,
      fight: null,
      battles: [{ points: 92 }, { points: 60 }, { points: 68 }],
    } as unknown as Parameters<typeof cardText>[1];
    assert.strictEqual(
      cardText(3, mine, 'Room Reader'),
      'SubClash #3: 220/300, Room Reader. Rounds: 92 · 60 · 68. Can you read the room better?'
    );
  });
});


describe('leave-one-out crowd scoring display', () => {
  it('measures the verdict against the same crowd target used for points', () => {
    assert.strictEqual(readMiss({ guessA: 60, crowdA: 65, scoreCrowdA: 70 }), 10);
  });

  it('keeps compatibility with results that predate the leave-one-out field', () => {
    assert.strictEqual(readMiss({ guessA: 60, crowdA: 65 }), 5);
  });
});

describe('policyLinks', () => {
  it('shows nothing until URLs are set', () => {
    assert.deepStrictEqual(policyLinks('', ''), []);
  });

  it('shows only well-formed https links', () => {
    assert.deepStrictEqual(policyLinks('https://example.com/privacy', 'http://example.com/terms'), [
      { label: 'Privacy', url: 'https://example.com/privacy' },
    ]);
    assert.deepStrictEqual(policyLinks('javascript:alert(1)', 'not a url'), []);
    assert.strictEqual(policyLinks('https://a.test/p', 'https://a.test/t').length, 2);
  });
});

describe('battle snapshot readers', () => {
  it('prefers the stored question and unit, and falls back for old battles', () => {
    assert.strictEqual(questionOf({ metric: 'size', question: 'Frozen question?' }), 'Frozen question?');
    assert.strictEqual(questionOf({ metric: 'size' }), METRIC_INFO.size.question);
    assert.strictEqual(unitOf({ metric: 'buzz', unit: 'frozen unit' }), 'frozen unit');
    assert.strictEqual(unitOf({ metric: 'buzz' }), METRIC_INFO.buzz.unit);
  });

  it('never throws for a metric id it does not know', () => {
    assert.strictEqual(questionOf({ metric: 'words:cat' }), 'Which community comes out ahead?');
    assert.strictEqual(unitOf({ metric: 'words:cat' }), 'points');
    // Inherited object keys are not metric ids.
    assert.strictEqual(unitOf({ metric: 'constructor' }), 'points');
  });

  it('uses the stored winner, else works it out from the numbers', () => {
    assert.strictEqual(winnerOfBattle({ statA: 5, statB: 9 }), 'B');
    assert.strictEqual(winnerOfBattle({ statA: 5, statB: 5 }), 'draw');
    assert.strictEqual(winnerOfBattle({ statA: 5, statB: 9, winner: 'A' }), 'A');
  });
});

describe('metric registry: stat, window, direction', () => {
  const posts = (...pairs: [number, number][]) => pairs.map(([score, comments]) => ({ score, comments, title: 'a post' }));
  const ten = (score: number, comments: number) => Array.from({ length: 10 }, () => ({ score, comments, title: 'a post' }));

  it('keeps the three original ids and maps them onto the registry', () => {
    assert.deepStrictEqual(parseMetricId('topScore'), { stat: 'bestPost', window: 'week', direction: 'more' });
    assert.deepStrictEqual(parseMetricId('buzz'), { stat: 'totalComments', window: 'week', direction: 'more' });
    assert.deepStrictEqual(parseMetricId('size'), { stat: 'members', window: 'week', direction: 'more' });
    assert.strictEqual(infoFor('topScore')?.question, METRIC_INFO.topScore.question);
  });

  it('has one canonical id per judgement', () => {
    assert.strictEqual(canonicalMetricId('bestPost:week:more'), 'topScore');
    assert.strictEqual(canonicalMetricId('totalComments:week:more'), 'buzz');
    assert.strictEqual(canonicalMetricId('members:year:more'), 'size');
    assert.strictEqual(canonicalMetricId('members:day:fewer'), 'members:week:fewer');
    assert.strictEqual(canonicalMetricId('avgComments:month:fewer'), 'avgComments:month:fewer');
  });

  it('rejects ids it does not know, including a window it lacks and inherited keys', () => {
    for (const bad of ['', 'vibes', 'avgComments:decade:more', 'wordCount:week:more', 'avgScore:week:sideways', 'constructor', 'toString:week:more']) {
      assert.strictEqual(canonicalMetricId(bad), null, bad);
    }
  });

  it('windows: a stat the window does not change reads the week', () => {
    assert.strictEqual(windowOfMetric('avgScore:year:more'), 'year');
    assert.strictEqual(windowOfMetric('members:week:fewer'), 'week');
    assert.strictEqual(windowOfMetric('size'), 'week');
    assert.strictEqual(windowOfMetric('nonsense'), 'week');
  });

  it('computes each stat, with averages to one decimal', () => {
    const input = { subscribers: 1234, posts: posts([100, 4], [50, 9], [3, 2]) };
    const calc = (stat: string) => statValue({ stat, window: 'week', direction: 'more' } as never, input);
    assert.strictEqual(calc('bestPost'), 100);
    assert.strictEqual(calc('totalScore'), 153);
    assert.strictEqual(calc('avgScore'), 51);
    assert.strictEqual(calc('mostDiscussed'), 9);
    assert.strictEqual(calc('totalComments'), 15);
    assert.strictEqual(calc('avgComments'), 5);
    assert.strictEqual(calc('members'), 1234);
    assert.strictEqual(statValue({ stat: 'avgComments', window: 'week', direction: 'more' }, { subscribers: 1, posts: posts([1, 1], [1, 2], [1, 2]) }), 1.7);
  });

  it('a missing number is null, never zero', () => {
    const quiet = { subscribers: null, posts: [] };
    for (const stat of ['bestPost', 'totalScore', 'avgScore', 'mostDiscussed', 'totalComments', 'avgComments', 'members'] as const) {
      assert.strictEqual(statValue({ stat, window: 'day', direction: 'more' }, quiet), null, stat);
    }
  });

  it('"fewer" needs enough posts so a quiet community cannot win by being quiet', () => {
    const few = { subscribers: 10, posts: posts([5, 0], [4, 0], [3, 0]) };
    assert.strictEqual(statValue({ stat: 'totalComments', window: 'week', direction: 'more' }, few), 0);
    assert.strictEqual(statValue({ stat: 'totalComments', window: 'week', direction: 'fewer' }, few), null);
    const enough = { subscribers: 10, posts: Array.from({ length: MIN_POSTS_FOR_FEWER }, () => ({ score: 1, comments: 2, title: 'a post' })) };
    assert.strictEqual(statValue({ stat: 'totalComments', window: 'week', direction: 'fewer' }, enough), 16);
    // Members does not depend on posts.
    assert.strictEqual(statValue({ stat: 'members', window: 'week', direction: 'fewer' }, { subscribers: 5, posts: [] }), 5);
    assert.strictEqual(ten(1, 1).length, 10);
  });

  it('direction flips the winner, and a tie is still a draw', () => {
    const more = { stat: 'avgScore', window: 'week', direction: 'more' } as const;
    const fewer = { ...more, direction: 'fewer' } as const;
    assert.strictEqual(winnerFor(more, 9, 5), 'A');
    assert.strictEqual(winnerFor(fewer, 9, 5), 'B');
    assert.strictEqual(winnerFor(more, 5, 9), 'B');
    assert.strictEqual(winnerFor(fewer, 5, 9), 'A');
    assert.strictEqual(winnerFor(fewer, 7, 7), 'draw');
    assert.strictEqual(winnerFor(fewer, -3, -8), 'B');
  });

  it('every stat, window and direction writes a question and a unit', () => {
    for (const stat of STAT_OPTIONS) {
      for (const window of WINDOW_OPTIONS) {
        for (const direction of DIRECTION_OPTIONS) {
          const id = metricIdFor({ stat: stat.id, window: window.id, direction: direction.id, ...(stat.needsWord ? { word: 'pizza' } : {}) });
          const info = infoFor(id);
          assert.ok(info, id);
          assert.ok(info.question.endsWith('?'), id);
          assert.ok(info.unit.length > 0, id);
        }
      }
    }
    assert.match(infoFor('avgComments:month:fewer')?.question ?? '', /past month.*fewer comments/);
  });

  it('formatStat keeps one decimal for averages', () => {
    assert.strictEqual(formatStat(4.6), '4.6');
    assert.strictEqual(formatStat(5), '5');
    assert.strictEqual(formatStat(51.04), '51');
    assert.strictEqual(formatStat(-2.5), '-2.5');
  });
});

describe('structured pitch comments', () => {
  it('round-trips every stat, window and direction through the comment', () => {
    for (const stat of STAT_OPTIONS) {
      for (const window of WINDOW_OPTIONS) {
        for (const direction of DIRECTION_OPTIONS) {
          const metric = metricIdFor({ stat: stat.id, window: window.id, direction: direction.id, ...(stat.needsWord ? { word: 'pizza' } : {}) });
          const pitch = { a: 'cats', b: 'dogs', metric };
          assert.deepStrictEqual(parsePitch(formatPitch(pitch)), pitch, metric);
        }
      }
    }
  });

  it('writes a readable line', () => {
    assert.match(formatPitch({ a: 'cats', b: 'dogs', metric: 'avgComments:month:fewer' }), /Judged on: Average comments · past month · lower wins/);
    assert.match(formatPitch({ a: 'cats', b: 'dogs', metric: 'size' }), /Judged on: Members · higher wins/);
  });

  it('reads only the Judged on line, so a stray keyword cannot change the metric', () => {
    const body = 'Pitch\n\n**r/cats vs r/dogs**\n\nJudged on: Average score · past week · lower wins\n\nthe comments here are great, and the members too';
    assert.deepStrictEqual(parsePitch(body), { a: 'cats', b: 'dogs', metric: 'avgScore:week:fewer' });
  });

  it('still reads the original keyword line of older app comments', () => {
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: comments')?.metric, 'buzz');
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: members')?.metric, 'size');
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: score')?.metric, 'topScore');
  });

  it('drops a Judged on line it cannot read rather than guessing', () => {
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: vibes'), null);
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: Average comments · past decade · lower wins'), null);
  });

  it('reads hand-typed structured text, and keeps the keyword fallback', () => {
    assert.strictEqual(parsePitch('r/nba vs r/soccer | average comments, past month, lower wins')?.metric, 'avgComments:month:fewer');
    assert.strictEqual(parsePitch('r/nba vs r/soccer total comments')?.metric, 'buzz');
  });

  it('drops a hand-typed label that leaves out its window or direction', () => {
    assert.strictEqual(parsePitch('r/nba vs r/soccer | average comments, lower wins'), null);
    assert.strictEqual(parsePitch('r/nba vs r/soccer | average comments, past month'), null);
    assert.strictEqual(parsePitch('r/nba vs r/soccer\n\nAverage score'), null);
    assert.strictEqual(parsePitch('r/nba vs r/soccer\n\nJudged on: Average comments'), null);
  });

  it('cleanPitch canonicalises and rejects', () => {
    assert.deepStrictEqual(cleanPitch({ a: 'cats', b: 'dogs', metric: 'members:day:more' }), { a: 'cats', b: 'dogs', metric: 'size' });
    assert.deepStrictEqual(cleanPitch({ a: 'cats', b: 'dogs', metric: 'avgComments:month:fewer' }), { a: 'cats', b: 'dogs', metric: 'avgComments:month:fewer' });
    assert.strictEqual(cleanPitch({ a: 'cats', b: 'dogs', metric: 'avgComments:decade:fewer' }), null);
  });

  it('parseJudgeLabel is strict about what it accepts', () => {
    assert.strictEqual(parseJudgeLabel('Members'), 'size');
    assert.strictEqual(parseJudgeLabel('Members · lower wins'), 'members:week:fewer');
    // The bare name of an original stat keeps its original meaning; no other stat does.
    assert.strictEqual(parseJudgeLabel('Total comments'), 'buzz');
    assert.strictEqual(parseJudgeLabel('Top post score'), 'topScore');
    assert.strictEqual(parseJudgeLabel('Average comments'), null);
    assert.strictEqual(parseJudgeLabel('Community age'), null);
    // A windowed stat needs its window and its direction.
    assert.strictEqual(parseJudgeLabel('Total comments · lower wins'), null);
    assert.strictEqual(parseJudgeLabel('Total comments · past month'), null);
    assert.strictEqual(parseJudgeLabel('Average score · past week'), null);
    assert.strictEqual(parseJudgeLabel('Average score · past week · higher wins'), 'avgScore:week:more');
    // A stat with no window needs only its direction.
    assert.strictEqual(parseJudgeLabel('Community age · lower wins'), 'communityAge:week:fewer');
    assert.strictEqual(parseJudgeLabel('Community age · higher wins'), 'communityAge:week:more');
    assert.strictEqual(parseJudgeLabel('Total comments · past week · higher wins · extra'), null);
    assert.strictEqual(parseJudgeLabel('Total comments · past week · past month'), null);
    assert.strictEqual(parseJudgeLabel(describeJudge({ stat: 'avgScore', window: 'year', direction: 'fewer' })), 'avgScore:year:fewer');
  });
});

describe('formatPair', () => {
  it('matches formatStat when the two numbers already read differently', () => {
    assert.deepStrictEqual(formatPair(842, 1234), ['842', '1.2k']);
    assert.deepStrictEqual(formatPair(5_600_000, 48_200), ['5.6M', '48k']);
  });

  it('adds digits only when two different numbers would read the same', () => {
    assert.deepStrictEqual(formatPair(1_230_000, 1_240_000), ['1.23M', '1.24M']);
    assert.deepStrictEqual(formatPair(3012.4, 3041.9), ['3.01k', '3.04k']);
    assert.deepStrictEqual(formatPair(48_200, 48_400), ['48.2k', '48.4k']);
    assert.deepStrictEqual(formatPair(1_000_100, 1_000_900), ['1M', '1.001M']);
  });

  it('leaves a true tie reading the same', () => {
    assert.deepStrictEqual(formatPair(1_230_000, 1_230_000), ['1.2M', '1.2M']);
    assert.deepStrictEqual(formatPair(0, 0), ['0', '0']);
  });

  it('keeps the order and handles negatives', () => {
    assert.deepStrictEqual(formatPair(1_240_000, 1_230_000), ['1.24M', '1.23M']);
    assert.deepStrictEqual(formatPair(-2.5, 4.6), ['-2.5', '4.6']);
  });

  it('never makes two different numbers read alike', () => {
    for (const [a, b] of [[10_000, 10_400], [999_000, 999_400], [100_000, 100_900], [0.1, 0.2], [2_000_000, 2_049_000]] as const) {
      const [x, y] = formatPair(a, b);
      assert.notStrictEqual(x, y, `${a} vs ${b}`);
    }
  });
});

describe('today\'s chase', () => {
  it('names the Oracle goal for the day', () => {
    assert.strictEqual(chaseLine(3), 'Today: call all 3 for Oracle');
  });
});

describe('your own pitch', () => {
  // A battle nobody pitched has no `author` key at all (the shape the server sends).
  const battles: { author?: string }[] = [{}, { author: 'Pitcher_One' }, {}];
  it('finds the battle you pitched, whatever the name\'s case', () => {
    assert.strictEqual(ownPitchIndex(battles, 'pitcher_one'), 1);
    assert.strictEqual(ownPitchIndex(battles, 'PITCHER_ONE'), 1);
  });
  it('is -1 for anyone else, a blank name or a lineup with no pitch', () => {
    assert.strictEqual(ownPitchIndex(battles, 'someone_else'), -1);
    assert.strictEqual(ownPitchIndex(battles, ''), -1);
    assert.strictEqual(ownPitchIndex([{}], 'pitcher_one'), -1);
  });
});
