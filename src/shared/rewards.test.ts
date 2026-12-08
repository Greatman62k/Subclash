import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  BULLSEYE_MISS,
  COIN_FLIP_BAND,
  EMPTY_BESTS,
  EARLY_READ_PLAYERS,
  MIN_PLAYERS_FOR_RECAP,
  NEAR_BULLSEYE_WINDOW,
  WHISPERER_BULLSEYES,
  applyBests,
  gameDayFor,
  isPerfectDay,
  isUpset,
  nearMissFor,
  readMiss,
  cardText,
  shareText,
  streakInfoFor,
  titlesFor,
  titlesLine,
  verdictFor,
} from './game.js';

const play = (over: Partial<Parameters<typeof verdictFor>[0]>) => ({
  winner: 'A' as const,
  correct: true,
  upset: false,
  guessA: 60,
  crowdA: 40,
  ...over,
});

describe('verdictFor', () => {
  it('calls a right winner with a close read a bullseye', () => {
    const v = verdictFor(play({ guessA: 52, crowdA: 55 }));
    assert.deepStrictEqual(v, { label: 'Bullseye', tone: 'great' });
  });

  it('treats exactly the bullseye distance as a bullseye, one more as not', () => {
    assert.strictEqual(
      verdictFor(play({ guessA: 50, crowdA: 50 + BULLSEYE_MISS })).label,
      'Bullseye'
    );
    assert.notStrictEqual(
      verdictFor(play({ guessA: 50, crowdA: 51 + BULLSEYE_MISS })).label,
      'Bullseye'
    );
  });

  it('rewards a right call against a crowd that got it wrong', () => {
    const v = verdictFor(play({ upset: true }));
    assert.deepStrictEqual(v, { label: 'Beat the crowd', tone: 'great' });
  });

  it('keeps a plain right call modest', () => {
    assert.deepStrictEqual(verdictFor(play({})), {
      label: 'Called it',
      tone: 'good',
    });
  });

  it('credits a close read on a wrong call', () => {
    const v = verdictFor(play({ correct: false, guessA: 48, crowdA: 50 }));
    assert.deepStrictEqual(v, { label: 'Read the room', tone: 'good' });
  });

  it('softens a miss when the crowd missed too', () => {
    const v = verdictFor(play({ correct: false, upset: true }));
    assert.deepStrictEqual(v, { label: 'The crowd fell for it', tone: 'miss' });
  });

  it('is plain about a miss on both counts', () => {
    const v = verdictFor(play({ correct: false }));
    assert.deepStrictEqual(v, { label: 'Not this time', tone: 'miss' });
  });

  it('calls a dead heat a dead heat', () => {
    assert.strictEqual(verdictFor(play({ winner: 'draw' })).label, 'Dead heat');
  });
});

const nearPlay = (over: Partial<Parameters<typeof nearMissFor>[0]>) => ({
  winner: 'A' as const,
  correct: true,
  guessA: 50,
  crowdA: 50,
  players: 20,
  ...over,
});

describe('nearMissFor: just outside a Bullseye', () => {
  it('says nothing for a Bullseye, which has its own verdict', () => {
    assert.strictEqual(
      nearMissFor(nearPlay({ crowdA: 50 + BULLSEYE_MISS })),
      null
    );
  });

  it('starts one point past the Bullseye and says how far', () => {
    assert.deepStrictEqual(
      nearMissFor(nearPlay({ crowdA: 51 + BULLSEYE_MISS })),
      { kind: 'bullseye', text: 'So close: 1 point from a Bullseye.' }
    );
    assert.strictEqual(
      nearMissFor(nearPlay({ crowdA: 52 + BULLSEYE_MISS }))?.text,
      'So close: 2 points from a Bullseye.'
    );
  });

  it('stops at the end of the window', () => {
    const edge = BULLSEYE_MISS + NEAR_BULLSEYE_WINDOW;
    assert.strictEqual(
      nearMissFor(nearPlay({ crowdA: 50 + edge }))?.text,
      `So close: ${NEAR_BULLSEYE_WINDOW} points from a Bullseye.`
    );
    assert.strictEqual(nearMissFor(nearPlay({ crowdA: 51 + edge })), null);
  });

  it('works when the guess is above the crowd, and from the scoring target', () => {
    assert.strictEqual(
      nearMissFor(nearPlay({ guessA: 62, crowdA: 55 }))?.kind,
      'bullseye'
    );
    // scoreCrowdA is what readMiss grades against, as in verdictFor.
    assert.strictEqual(
      nearMissFor(nearPlay({ guessA: 50, crowdA: 50, scoreCrowdA: 57 }))?.kind,
      'bullseye'
    );
  });

  it('agrees with verdictFor: a line only where the verdict is not a Bullseye', () => {
    for (let miss = 0; miss <= 15; miss++) {
      const p = { ...play({}), guessA: 50, crowdA: 50 + miss, players: 20 };
      const bullseye = verdictFor(p).label === 'Bullseye';
      const line = nearMissFor(p);
      assert.ok(!(bullseye && line), `miss ${miss}`);
    }
  });

  it('does not need many players, as a Bullseye does not', () => {
    assert.strictEqual(
      nearMissFor(nearPlay({ crowdA: 51 + BULLSEYE_MISS, players: 1 }))?.kind,
      'bullseye'
    );
  });

  it('is silent for a wrong call that was far off, or a dead heat', () => {
    assert.strictEqual(
      nearMissFor(nearPlay({ correct: false, guessA: 10, crowdA: 80 })),
      null
    );
    assert.strictEqual(
      nearMissFor(nearPlay({ winner: 'draw', crowdA: 51 + BULLSEYE_MISS })),
      null
    );
  });
});

describe('nearMissFor: a lost call on a coin-flip crowd', () => {
  it('names the split, bigger side first', () => {
    assert.deepStrictEqual(
      nearMissFor(nearPlay({ correct: false, guessA: 30, crowdA: 52 })),
      { kind: 'coinflip', text: 'A coin flip: the crowd split 52/48.' }
    );
    assert.strictEqual(
      nearMissFor(nearPlay({ correct: false, guessA: 30, crowdA: 47.6 }))?.text,
      'A coin flip: the crowd split 52/48.'
    );
    assert.strictEqual(
      nearMissFor(nearPlay({ correct: false, guessA: 30, crowdA: 50 }))?.text,
      'A coin flip: the crowd split 50/50.'
    );
  });

  it('covers exactly the band isUpset leaves alone', () => {
    const lost = (crowdA: number) =>
      nearMissFor(nearPlay({ correct: false, guessA: 30, crowdA }));
    assert.strictEqual(lost(50 + COIN_FLIP_BAND)?.kind, 'coinflip');
    assert.strictEqual(lost(50 - COIN_FLIP_BAND)?.kind, 'coinflip');
    assert.strictEqual(lost(50 + COIN_FLIP_BAND + 0.1), null);
    assert.strictEqual(lost(50 - COIN_FLIP_BAND - 0.1), null);
    for (const crowdA of [44.9, 45, 50, 55, 55.1]) {
      const upset = isUpset(crowdA, 'B', 20);
      assert.strictEqual(lost(crowdA) === null, upset || Math.abs(crowdA - 50) > 5);
    }
  });

  it('waits for enough players to call a split a crowd', () => {
    const few = nearPlay({ correct: false, guessA: 30, crowdA: 50 });
    assert.strictEqual(
      nearMissFor({ ...few, players: MIN_PLAYERS_FOR_RECAP - 1 }),
      null
    );
    assert.strictEqual(
      nearMissFor({ ...few, players: MIN_PLAYERS_FOR_RECAP })?.kind,
      'coinflip'
    );
  });

  it('is not said to a player who called it, or after a dead heat', () => {
    assert.strictEqual(nearMissFor(nearPlay({ crowdA: 50, guessA: 30 })), null);
    assert.strictEqual(
      nearMissFor(nearPlay({ winner: 'draw', correct: false, crowdA: 50 })),
      null
    );
  });
});

// One battle for the titles: a plain won call, 20 players, a read well off the crowd.
const tb = (over: Partial<Parameters<typeof titlesFor>[0]['battles'][number]>) => ({
  winner: 'A' as const,
  correct: true,
  upset: false,
  guessA: 80,
  crowdA: 40,
  players: 20,
  ...over,
});
const bull = tb({ guessA: 50, crowdA: 52 });
const lost = tb({ correct: false });
const ids = (battles: ReturnType<typeof tb>[]) => titlesFor({ battles }).map((t) => t.id);

describe('titlesFor', () => {
  it('gives nothing for an ordinary day, or an empty one', () => {
    assert.deepStrictEqual(ids([lost, lost, lost]), []);
    assert.deepStrictEqual(ids([]), []);
  });

  it('crowns an Oracle for every winner called, a dead heat included', () => {
    assert.deepStrictEqual(ids([tb({}), tb({}), tb({})]), ['oracle']);
    assert.deepStrictEqual(ids([tb({}), tb({ winner: 'draw' }), tb({})]), ['oracle']);
    assert.deepStrictEqual(ids([tb({}), lost, tb({})]), []);
    assert.strictEqual(titlesFor({ battles: [tb({})] })[0]?.why, 'Called every winner');
  });

  it('needs two Bullseyes for Crowd Whisperer, and counts them', () => {
    assert.strictEqual(WHISPERER_BULLSEYES, 2);
    assert.deepStrictEqual(ids([bull, lost, lost]), []);
    assert.deepStrictEqual(ids([bull, bull, lost]), ['whisperer']);
    const three = titlesFor({ battles: [bull, bull, bull] });
    assert.deepStrictEqual(three.map((t) => t.id), ['oracle', 'whisperer']);
    assert.strictEqual(three[1]?.why, '3 Bullseyes');
    assert.strictEqual(titlesFor({ battles: [bull, bull, lost] })[0]?.why, '2 Bullseyes');
  });

  it('does not count a near miss, or a wrong call with a close read, as a Bullseye', () => {
    const near = tb({ guessA: 50, crowdA: 51 + BULLSEYE_MISS });
    assert.deepStrictEqual(ids([bull, near, lost]), []);
    const closeButLost = tb({ guessA: 50, crowdA: 52, correct: false });
    assert.deepStrictEqual(ids([bull, closeButLost, lost]), []);
  });

  it('counts a Bullseye toward Whisperer only once the crowd is more than the seed', () => {
    const thin = (players: number) => tb({ guessA: 50, crowdA: 52, players });
    assert.deepStrictEqual(
      ids([thin(EARLY_READ_PLAYERS), thin(EARLY_READ_PLAYERS), lost]),
      ['whisperer']
    );
    assert.deepStrictEqual(
      ids([thin(EARLY_READ_PLAYERS - 1), thin(EARLY_READ_PLAYERS), lost]),
      []
    );
  });

  it('makes a Contrarian of anyone who called an upset, whatever the read', () => {
    assert.deepStrictEqual(ids([tb({ upset: true }), lost, lost]), ['contrarian']);
    // A lost call on an upset is the crowd falling for it, not a title.
    assert.deepStrictEqual(ids([tb({ upset: true, correct: false }), lost, lost]), []);
    // A Bullseye on an upset still counts: the read and the call are separate.
    assert.deepStrictEqual(
      ids([tb({ upset: true, guessA: 50, crowdA: 52 }), lost, lost]),
      ['contrarian']
    );
  });

  it('can earn all three, in a fixed order', () => {
    const both = tb({ upset: true, guessA: 50, crowdA: 52 });
    assert.deepStrictEqual(ids([both, bull, tb({})]), ['oracle', 'whisperer', 'contrarian']);
  });
});

describe('titles in the share text', () => {
  const day = (battles: ReturnType<typeof tb>[]) =>
    ({
      total: 250,
      maxTotal: 300,
      streak: 1,
      upset: null,
      fight: null,
      battles: battles.map((b) => ({ ...b, points: 80, a: 'cats', b: 'dogs' })),
    }) as unknown as Parameters<typeof shareText>[1];

  it('names them in the comment, after the rounds, and adds nothing otherwise', () => {
    const text = shareText(4, day([bull, bull, tb({ upset: true })]));
    assert.match(text, /Rounds: 80 · 80 · 80\n\nTitles: Oracle · Crowd Whisperer · Contrarian\n\n/);
    assert.ok(!shareText(4, day([lost, lost, lost])).includes('Titles'));
  });

  it('keeps the card on one line and unchanged without a title', () => {
    assert.strictEqual(
      cardText(4, day([lost, lost, lost]), 'Room Reader'),
      'SubClash #4: 250/300, Room Reader. Rounds: 80 · 80 · 80. Can you read the room better?'
    );
    assert.strictEqual(
      cardText(4, day([tb({}), tb({}), tb({})]), 'Room Reader'),
      'SubClash #4: 250/300, Room Reader. Rounds: 80 · 80 · 80. Titles: Oracle. Can you read the room better?'
    );
  });

  it('leaves out a title the headline already says', () => {
    const perfect = day([tb({}), tb({}), tb({})]);
    assert.strictEqual(
      cardText(4, perfect, 'Oracle', ['oracle']),
      'SubClash #4: 250/300, Oracle. Rounds: 80 · 80 · 80. Can you read the room better?'
    );
    // Only the covered one goes; the others stay.
    const more = day([tb({ upset: true }), tb({}), tb({})]);
    assert.match(cardText(4, more, 'Oracle', ['oracle']), /Titles: Contrarian\. Can/);
    assert.strictEqual(titlesLine(perfect, ['oracle']), '');
    assert.strictEqual(titlesLine(perfect), 'Titles: Oracle');
  });

  it('is empty when there is nothing to say, so callers can skip it', () => {
    assert.strictEqual(titlesLine(day([lost])), '');
  });
});

describe('readMiss and isPerfectDay', () => {
  it('rounds the gap between guess and crowd', () => {
    assert.strictEqual(readMiss({ guessA: 40, crowdA: 62.4 }), 22);
    assert.strictEqual(readMiss({ guessA: 70, crowdA: 41 }), 29);
  });

  it('needs every winner called, and at least one battle', () => {
    assert.strictEqual(isPerfectDay({ battles: [] }), false);
    assert.strictEqual(
      isPerfectDay({ battles: [{ correct: true }, { correct: true }] }),
      true
    );
    assert.strictEqual(
      isPerfectDay({ battles: [{ correct: true }, { correct: false }] }),
      false
    );
  });
});

describe('applyBests', () => {
  it('never celebrates a first day', () => {
    const next = applyBests(EMPTY_BESTS, 240, 1, true);
    assert.deepStrictEqual(next, { day: 240, streak: 1, perfect: 1, broke: [] });
  });

  it('flags a better day and keeps the higher number', () => {
    const prev = { day: 200, streak: 3, perfect: 1, broke: [] };
    const next = applyBests(prev, 250, 1, false);
    assert.deepStrictEqual(next.broke, ['day']);
    assert.strictEqual(next.day, 250);
    assert.strictEqual(next.streak, 3);
    assert.strictEqual(next.perfect, 1);
  });

  it('does not flag a worse or equal day', () => {
    const prev = { day: 200, streak: 3, perfect: 0, broke: [] };
    assert.deepStrictEqual(applyBests(prev, 200, 1, false).broke, []);
    assert.strictEqual(applyBests(prev, 120, 1, false).day, 200);
  });

  it('flags a longer streak, but only from two days up', () => {
    const prev = { day: 100, streak: 3, perfect: 0, broke: [] };
    assert.deepStrictEqual(applyBests(prev, 50, 4, false).broke, ['streak']);
    assert.deepStrictEqual(applyBests(prev, 50, 3, false).broke, []);
    const one = { day: 100, streak: 1, perfect: 0, broke: [] };
    assert.deepStrictEqual(applyBests(one, 50, 2, false).broke, ['streak']);
  });

  it('can break both at once', () => {
    const prev = { day: 100, streak: 2, perfect: 0, broke: [] };
    assert.deepStrictEqual(applyBests(prev, 150, 3, true).broke, [
      'day',
      'streak',
    ]);
  });

  it('counts perfect days', () => {
    const prev = { day: 100, streak: 2, perfect: 4, broke: [] };
    assert.strictEqual(applyBests(prev, 50, 1, true).perfect, 5);
    assert.strictEqual(applyBests(prev, 50, 1, false).perfect, 4);
  });
});

describe('gameDayFor and streakInfoFor', () => {
  it('keeps yesterday as the live post until the next one goes up', () => {
    // Post time is 14:00 UTC. 2026-12-05 at 13:59 still belongs to day 0.
    assert.strictEqual(gameDayFor(new Date('2026-12-05T13:59:00Z')), 0);
    assert.strictEqual(gameDayFor(new Date('2026-12-05T14:00:00Z')), 1);
  });

  it('puts a streak on the line when yesterday was played and today was not', () => {
    const now = new Date('2026-12-06T15:00:00Z'); // game day 2
    assert.deepStrictEqual(streakInfoFor(1, 4, 2, now), {
      count: 4,
      atRisk: true,
    });
  });

  it('is not at risk once today is played', () => {
    const now = new Date('2026-12-06T15:00:00Z');
    assert.deepStrictEqual(streakInfoFor(2, 5, 2, now), {
      count: 5,
      atRisk: false,
    });
  });

  it('has nothing to lose after a missed day, or with no streak', () => {
    const now = new Date('2026-12-06T15:00:00Z');
    assert.deepStrictEqual(streakInfoFor(0, 4, 2, now), {
      count: 0,
      atRisk: false,
    });
    assert.deepStrictEqual(streakInfoFor(null, 0, 2, now), {
      count: 0,
      atRisk: false,
    });
  });

  it('never calls an old post the one that saves a streak', () => {
    const now = new Date('2026-12-10T15:00:00Z'); // game day 6
    assert.deepStrictEqual(streakInfoFor(1, 4, 2, now), {
      count: 4,
      atRisk: false,
    });
  });
});
