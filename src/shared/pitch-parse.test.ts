import { describe, it } from 'node:test';
import assert from 'node:assert';
import { formatPitch, parsePitch } from './pitch.js';
import { isJudgeLabelLine } from './metrics.js';

const metricOf = (body: string): string | null => parsePitch(body)?.metric ?? null;

describe('a hand-typed pitch that asks a question', () => {
  it('reads a short question that asks for the keyword outright', () => {
    assert.strictEqual(metricOf('r/cats vs r/dogs, who is chattiest?'), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs who is chattier?'), 'buzz');
    assert.strictEqual(metricOf("r/cats vs r/dogs - who's chattiest??"), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nWho has more comments?'), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs\n\n**Which one gets the most comments?**'), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs\n> which is bigger?'), 'size');
    assert.strictEqual(metricOf('r/cats vs r/dogs, which has more members of the two?'), 'size');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nso which sub has more subscribers?'), 'size');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nWho has the higher score?'), 'topScore');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nwhich wins the top score overall?'), 'topScore');
  });

  it('reads a question asked before the matchup', () => {
    assert.strictEqual(metricOf('Which is chattiest: r/cats vs r/dogs?'), 'buzz');
    assert.strictEqual(metricOf('who has more members, r/cats vs r/dogs?'), 'size');
    assert.strictEqual(metricOf('Who has the most comments - r/cats vs r/dogs ?'), 'buzz');
    // The question mark has to end the matchup's line.
    assert.strictEqual(metricOf('Who has more comments: r/cats vs r/dogs\nplease approve'), 'topScore');
    assert.strictEqual(metricOf('Who has more comments: r/cats vs r/dogs, thanks?'), 'topScore');
  });

  it('does not read a question that changes what is asked', () => {
    // Each of these holds a keyword, and each would be the wrong metric if the keyword were read alone.
    for (const text of [
      'who has fewer comments?',
      'who has the least comments?',
      'who has more comments per member?',
      'who has more average comments?',
      'who is not the chattiest?',
      "who isn't chattiest?",
      'who is bigger or chattier?',
      'who has more members and comments?',
      'which is more comments than members?',
      'who has more comments on their top posts?',
      'what about members?',
      'do we need members?',
      'is size the right stat?',
      'who has more members',
      'why is r/dogs so chatty?',
      'who is chattiest? thanks',
      'who is chattiest? who has more members?',
      'whose members are chattiest?',
    ]) {
      assert.strictEqual(metricOf(`r/cats vs r/dogs, ${text}`), 'topScore', text);
    }
  });

  it('leaves the structured and lead-in forms to win over a question', () => {
    assert.strictEqual(metricOf('r/cats vs r/dogs\nJudged on: Average comments · past month · lower wins\nwho has more members?'), 'avgComments:month:fewer');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nAverage comments · past month · lower wins\nwho is chattiest?'), 'avgComments:month:fewer');
    assert.strictEqual(metricOf('r/cats vs r/dogs, judged on members, who is chattiest?'), 'size');
  });

  it('is only for a hand-typed pitch: the app\'s own comment never reads a question', () => {
    const comment = `${formatPitch({ a: 'cats', b: 'dogs', metric: 'size' })}\n\nwho is chattiest?`;
    assert.strictEqual(metricOf(comment), 'size');
  });
});

describe('a hand-typed pitch with no "Judged on:" line', () => {
  it('reads a keyword that is the only text after the matchup, or on its own line', () => {
    assert.strictEqual(metricOf('r/cats vs r/dogs members'), 'size');
    assert.strictEqual(metricOf('r/cats vs r/dogs score'), 'topScore');
    assert.strictEqual(metricOf('r/cats vs r/dogs - comments!'), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nmembers'), 'size');
    assert.strictEqual(metricOf('r/cats vs r/dogs\n\n**Comments**\nthanks'), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs\n> chattiest.'), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs'), 'topScore');
  });

  it('reads a keyword straight after "judged on" or "judged by"', () => {
    assert.strictEqual(metricOf('r/cats vs r/dogs judged on members'), 'size');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nJudged by the comments please'), 'buzz');
    // The first keyword after the lead-in wins; what follows is not scanned.
    assert.strictEqual(metricOf('r/cats vs r/dogs, judged by comments, not size'), 'buzz');
    assert.strictEqual(metricOf('r/cats vs r/dogs, judged by size, not comments'), 'size');
  });

  it('never scans the rest of the comment for a keyword', () => {
    // Each of these used to be read as a metric from a word in the middle of a sentence.
    assert.strictEqual(metricOf('r/cats vs r/dogs\nwe need more members to vote'), 'topScore');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nI think dogs get more comments'), 'topScore');
    assert.strictEqual(metricOf('r/cats vs r/dogs, not about size'), 'topScore');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nthe score is obvious, comments too'), 'topScore');
    assert.strictEqual(metricOf('r/cats vs r/dogs\nmembers and comments'), 'topScore');
  });

  it('reads a structured line on its own, so text around it cannot change it', () => {
    assert.strictEqual(
      metricOf('r/cats vs r/dogs\nAverage comments · past month · lower wins\nthanks!'),
      'avgComments:month:fewer'
    );
    assert.strictEqual(
      metricOf('r/cats vs r/dogs\n\nWord count · pizza · past month · higher wins\nplease approve'),
      'wordCount:month:more:pizza'
    );
    assert.strictEqual(
      metricOf('r/cats vs r/dogs Average comments · past month · lower wins'),
      'avgComments:month:fewer'
    );
  });

  it('drops a structured line it cannot read instead of guessing from a keyword', () => {
    // Before: the keyword scan found "comments" and the pitch became plain `buzz`.
    assert.strictEqual(metricOf('r/cats vs r/dogs\nAverage comments · past month · lower wins, thanks'), null);
    assert.strictEqual(metricOf('r/cats vs r/dogs\nAverage comments · past decade · lower wins'), null);
    assert.strictEqual(metricOf('r/cats vs r/dogs\nMembers · bigger wins'), null);
    // A word stat with no word is not a pitch, and does not fall back to the top-post score.
    assert.strictEqual(metricOf('r/cats vs r/dogs\nWord count · past month · higher wins'), null);
  });

  it('still checks the word of a hand-typed structured line', () => {
    assert.strictEqual(metricOf('r/cats vs r/dogs\nWord count · shit · past month · higher wins'), null);
    assert.strictEqual(metricOf('r/cats vs r/dogs\nWord count · cats · past month · higher wins'), null);
  });
});

describe('isJudgeLabelLine', () => {
  it('needs a stat name followed by the separator', () => {
    assert.strictEqual(isJudgeLabelLine('Average comments · past month · lower wins'), true);
    assert.strictEqual(isJudgeLabelLine('  **Word count** · pizza · past day · higher wins'), true);
    assert.strictEqual(isJudgeLabelLine('members'), false);
    assert.strictEqual(isJudgeLabelLine('who has more comments · lol'), false);
    assert.strictEqual(isJudgeLabelLine(''), false);
  });
});

describe('the app\'s own comment', () => {
  it('reads back to the same pitch, word included', () => {
    for (const metric of ['topScore', 'size', 'avgComments:month:fewer', 'wordCount:year:more:pizza', 'wordCount:day:fewer:r2d2']) {
      const pitch = { a: 'cats', b: 'dogs', metric };
      assert.deepStrictEqual(parsePitch(formatPitch(pitch)), pitch);
    }
  });
});

describe('a bolded structured line', () => {
  it('is dropped, not read as a keyword', () => {
    // parseJudgeLabel does not read bold markers, and the keyword scan must not get a turn.
    assert.strictEqual(metricOf('r/cats vs r/dogs\n**Average comments** · past month · lower wins'), null);
  });
});
