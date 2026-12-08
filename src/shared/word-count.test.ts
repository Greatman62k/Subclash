import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  WORD_MAX,
  canonicalMetricId,
  checkPitchInput,
  checkWord,
  cleanPitch,
  countWord,
  describeJudge,
  formatPitch,
  infoFor,
  metricIdFor,
  parseJudgeLabel,
  parseAllowedList,
  parseBannedList,
  parseMetricId,
  parsePitch,
  statValue,
  wordProblemText,
} from './game.js';
import type { WordProblem } from './game.js';

const judge = (word: string, over: Record<string, string> = {}) =>
  ({ stat: 'wordCount', window: 'month', direction: 'more', word, ...over }) as never;
const titled = (...titles: string[]) => ({
  subscribers: 100,
  posts: titles.map((title) => ({ score: 1, comments: 1, title })),
});

describe('countWord', () => {
  it('counts whole words only, ignoring case', () => {
    assert.strictEqual(countWord('Pizza night: PIZZA, pizza!', 'pizza'), 3);
    assert.strictEqual(countWord('Pizzas and pizzeria', 'pizza'), 0);
    assert.strictEqual(countWord('cat catalog concat', 'cat'), 1);
  });

  it('counts every occurrence in a title, not just whether one exists', () => {
    assert.strictEqual(countWord('Go go go', 'go'), 3);
  });

  it('keeps an apostrophe inside a word', () => {
    assert.strictEqual(countWord("don't stop, it's fine", 'don'), 0);
    assert.strictEqual(countWord("don't stop, it's fine", 'it'), 0);
    assert.strictEqual(countWord("'dogs' are good", 'dogs'), 1);
    assert.strictEqual(countWord('the \u2018dogs\u2019 bark', 'dogs'), 1);
  });

  it('splits on hyphens and other punctuation', () => {
    assert.strictEqual(countWord('A well-known (and loved) post', 'well'), 1);
    assert.strictEqual(countWord('A well-known (and loved) post', 'loved'), 1);
  });

  it('ignores accents, and matches digits', () => {
    assert.strictEqual(countWord('Café culture, cafe life', 'cafe'), 2);
    assert.strictEqual(countWord('Top 10 of 2024, not 20240', '2024'), 1);
  });

  it('is zero for an empty title or a word that is not there', () => {
    assert.strictEqual(countWord('', 'pizza'), 0);
    assert.strictEqual(countWord('nothing here', 'pizza'), 0);
  });
});

describe('checkWord', () => {
  it('accepts an ordinary word, in any case', () => {
    assert.strictEqual(checkWord('pizza', ['cats', 'dogs']), null);
    assert.strictEqual(checkWord('  Pizza ', ['cats', 'dogs']), null);
    assert.strictEqual(checkWord('2024', ['cats', 'dogs']), null);
  });

  it('rejects anything but letters and digits', () => {
    for (const bad of ['two words', 'pi-zza', "don't", 'pizza!', 'r/cats', 'caf\u00e9', 'a_b']) {
      assert.strictEqual(checkWord(bad, []), 'chars', bad);
    }
    assert.strictEqual(checkWord('', []), 'empty');
    assert.strictEqual(checkWord('   ', []), 'empty');
  });

  it('caps the length', () => {
    assert.strictEqual(checkWord('a', []), 'short');
    assert.strictEqual(checkWord('x'.repeat(WORD_MAX), []), null);
    assert.strictEqual(checkWord('x'.repeat(WORD_MAX + 1), []), 'long');
  });

  it('rejects banned words, inside a longer word and with digit swaps', () => {
    assert.strictEqual(checkWord('fuck', []), 'banned');
    assert.strictEqual(checkWord('FUCKING', []), 'banned');
    assert.strictEqual(checkWord('sh1t', []), 'banned');
    assert.strictEqual(checkWord('ass', []), 'banned');
  });

  it('does not ban ordinary words that merely contain a short banned one', () => {
    for (const fine of ['class', 'grape', 'assist', 'cocktail', 'analysis', 'passenger']) {
      assert.strictEqual(checkWord(fine, []), null, fine);
    }
  });

  it('rejects the name of either community, ignoring case', () => {
    assert.strictEqual(checkWord('cats', ['Cats', 'dogs']), 'name');
    assert.strictEqual(checkWord('DOGS', ['cats', 'dogs']), 'name');
    assert.strictEqual(checkWord('birds', ['cats', 'dogs']), null);
  });

  it('every problem has a message, and none lists a banned word', () => {
    const all: WordProblem[] = ['empty', 'chars', 'short', 'long', 'banned', 'name'];
    for (const problem of all) {
      assert.ok(wordProblemText(problem).length > 0, problem);
    }
    assert.ok(!/fuck|shit/i.test(wordProblemText('banned')));
  });
});

describe('the metric id carries the word', () => {
  it('writes and reads wordCount:window:direction:word', () => {
    const id = metricIdFor({ stat: 'wordCount', window: 'month', direction: 'fewer', word: 'Pizza' });
    assert.strictEqual(id, 'wordCount:month:fewer:pizza');
    assert.deepStrictEqual(parseMetricId(id), { stat: 'wordCount', window: 'month', direction: 'fewer', word: 'pizza' });
  });

  it('week and more is not collapsed into an original id', () => {
    assert.strictEqual(metricIdFor({ stat: 'wordCount', window: 'week', direction: 'more', word: 'pizza' }), 'wordCount:week:more:pizza');
  });

  it('needs a word for a word stat, and refuses one on any other stat', () => {
    assert.strictEqual(parseMetricId('wordCount:week:more'), null);
    assert.strictEqual(parseMetricId(metricIdFor({ stat: 'wordCount', window: 'week', direction: 'more' })), null);
    assert.strictEqual(parseMetricId('avgScore:week:more:pizza'), null);
    assert.strictEqual(parseMetricId('wordCount:week:more:a'), null);
    assert.strictEqual(parseMetricId(`wordCount:week:more:${'x'.repeat(WORD_MAX + 1)}`), null);
    assert.strictEqual(parseMetricId('wordCount:week:more:pi-zza'), null);
    assert.strictEqual(parseMetricId('wordCount:week:more:pizza:extra'), null);
  });

  it('the original ids and every earlier id are unchanged', () => {
    for (const id of ['topScore', 'buzz', 'size', 'avgComments:month:fewer', 'members:week:fewer']) {
      assert.strictEqual(canonicalMetricId(id), id, id);
    }
    assert.strictEqual(canonicalMetricId('members:day:more'), 'size');
  });

  it('writes a question and unit that name the word', () => {
    const more = infoFor('wordCount:month:more:pizza');
    assert.match(more?.question ?? '', /past month.*"pizza" more often in their titles\?$/);
    assert.match(more?.unit ?? '', /"pizza"/);
    assert.match(infoFor('wordCount:week:fewer:pizza')?.question ?? '', /"pizza" less often/);
  });
});

describe('the word count stat', () => {
  it('sums the word over every title', () => {
    const input = titled('Pizza pizza', 'No luck', 'Best PIZZA');
    assert.strictEqual(statValue(judge('pizza', { window: 'week' }), input), 3);
  });

  it('is 0, not missing, when posts exist but never say it', () => {
    assert.strictEqual(statValue(judge('pizza'), titled('a', 'b')), 0);
  });

  it('is missing when there are no posts', () => {
    assert.strictEqual(statValue(judge('pizza'), titled()), null);
  });

  it('"fewer" still needs enough posts', () => {
    assert.strictEqual(statValue(judge('pizza', { direction: 'fewer' }), titled('a', 'b', 'c')), null);
    assert.strictEqual(statValue(judge('pizza', { direction: 'fewer' }), titled(...Array.from({ length: 8 }, () => 'x'))), 0);
  });

  it('a word stat with no word is missing, never a count of everything', () => {
    assert.strictEqual(statValue({ stat: 'wordCount', window: 'week', direction: 'more' }, titled('a')), null);
  });
});

describe('the word in a pitch comment', () => {
  const metric = 'wordCount:month:fewer:pizza';

  it('writes a readable line', () => {
    assert.match(formatPitch({ a: 'cats', b: 'dogs', metric }), /Judged on: Word count · pizza · past month · lower wins/);
  });

  it('round-trips through the comment', () => {
    const pitch = { a: 'cats', b: 'dogs', metric };
    assert.deepStrictEqual(parsePitch(formatPitch(pitch)), pitch);
  });

  it('round-trips describeJudge and parseJudgeLabel for every window and direction', () => {
    for (const window of ['day', 'week', 'month', 'year'] as const) {
      for (const direction of ['more', 'fewer'] as const) {
        const j = { stat: 'wordCount', window, direction, word: 'pizza' } as const;
        assert.strictEqual(parseJudgeLabel(describeJudge(j)), metricIdFor(j), `${window} ${direction}`);
      }
    }
  });

  it('parseJudgeLabel is strict about where the word goes', () => {
    assert.strictEqual(parseJudgeLabel('Word count · pizza · past week · higher wins'), 'wordCount:week:more:pizza');
    // Missing window or direction is not filled in.
    assert.strictEqual(parseJudgeLabel('Word count · pizza'), null);
    assert.strictEqual(parseJudgeLabel('Word count · pizza · past month'), null);
    assert.strictEqual(parseJudgeLabel('Word count · pizza · higher wins'), null);
    assert.strictEqual(parseJudgeLabel('Word count'), null);
    assert.strictEqual(parseJudgeLabel('Word count · past month · pizza'), null);
    assert.strictEqual(parseJudgeLabel('Word count · past month · higher wins'), null);
    assert.strictEqual(parseJudgeLabel('Word count · pizza · pasta'), null);
    assert.strictEqual(parseJudgeLabel('Word count · pizza · past month · higher wins · extra'), null);
    assert.strictEqual(parseJudgeLabel('Word count · two words · past month'), null);
    // A stat with no word takes none.
    assert.strictEqual(parseJudgeLabel('Members · pizza'), null);
  });

  it('a word that looks like a keyword does not change the metric', () => {
    for (const word of ['comments', 'members', 'score', 'size']) {
      const body = formatPitch({ a: 'cats', b: 'dogs', metric: `wordCount:week:more:${word}` });
      assert.strictEqual(parsePitch(body)?.metric, `wordCount:week:more:${word}`, word);
    }
  });

  it('drops a word line it cannot read rather than guessing', () => {
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: Word count'), null);
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: Word count · two words'), null);
  });

  it('reads a hand-typed word line, and never scans the rest of the comment', () => {
    assert.strictEqual(parsePitch('r/cats vs r/dogs | word count, pizza, past month, higher wins')?.metric, 'wordCount:month:more:pizza');
    // Left incomplete it is dropped, not turned into the default.
    assert.strictEqual(parsePitch('r/cats vs r/dogs | word count, pizza, past month'), null);
    const body = 'Pitch\n\n**r/cats vs r/dogs**\n\nJudged on: Word count · pizza · past week · higher wins\n\nlots of comments and members here';
    assert.strictEqual(parsePitch(body)?.metric, 'wordCount:week:more:pizza');
  });
});

describe('cleanPitch checks the word, so a hand-typed comment cannot skip the form', () => {
  const base = { a: 'cats', b: 'dogs' };

  it('accepts a good word and writes it in lowercase', () => {
    assert.deepStrictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:Pizza' }), {
      ...base,
      metric: 'wordCount:week:more:pizza',
    });
  });

  it('refuses a banned word from the request and from a comment', () => {
    assert.strictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:fuck' }), null);
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: Word count · fuck · past week · higher wins'), null);
    assert.strictEqual(parsePitch('r/cats vs r/dogs | word count, sh1t'), null);
  });

  it('refuses either community name, whatever the case', () => {
    assert.strictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:cats' }), null);
    assert.strictEqual(cleanPitch({ a: 'Cats', b: 'dogs', metric: 'wordCount:week:more:CATS' }), null);
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: Word count · dogs'), null);
  });

  it('refuses a word that is too short, too long or not letters and digits', () => {
    assert.strictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:a' }), null);
    assert.strictEqual(cleanPitch({ ...base, metric: `wordCount:week:more:${'x'.repeat(WORD_MAX + 1)}` }), null);
    assert.strictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:pi zza' }), null);
    assert.strictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:' }), null);
  });

  it('says why', () => {
    assert.deepStrictEqual(checkPitchInput({ ...base, metric: 'wordCount:week:more:cats' }), { ok: false, problem: 'word', word: 'name' });
    assert.deepStrictEqual(checkPitchInput({ ...base, metric: 'wordCount:week:more:fuck' }), { ok: false, problem: 'word', word: 'banned' });
    assert.deepStrictEqual(checkPitchInput({ ...base, metric: 'nonsense' }), { ok: false, problem: 'metric' });
    assert.deepStrictEqual(checkPitchInput({ a: 'cats', b: 'cats', metric: 'size' }), { ok: false, problem: 'names' });
  });

  it('a lone original metric is still a complete pitch request', () => {
    assert.deepStrictEqual(cleanPitch({ ...base, metric: 'size' }), { ...base, metric: 'size' });
    assert.deepStrictEqual(cleanPitch({ ...base, metric: 'topScore' }), { ...base, metric: 'topScore' });
    assert.deepStrictEqual(cleanPitch({ ...base, metric: 'buzz' }), { ...base, metric: 'buzz' });
  });
});

describe('the banned list: gaps and stretched spellings', () => {
  it('blocks the words that used to pass', () => {
    for (const word of ['twat', 'wank', 'pedo', 'raped', 'fuuck']) {
      assert.strictEqual(checkWord(word, []), 'banned', word);
    }
  });

  it('blocks their other forms', () => {
    for (const word of ['twats', 'wanker', 'wanking', 'pedos', 'pedophile', 'paedophilia', 'rapes', 'raping', 'rapists', 'asses', 'assholes']) {
      assert.strictEqual(checkWord(word, []), 'banned', word);
    }
  });

  it('collapses repeated letters, so a stretched spelling is the same word', () => {
    for (const word of ['fuuuck', 'fuuck', 'shiiit', 'shhit', 'asss', 'assss', 'twaat', 'wankk', 'pedoo', 'biiitch', 'cuunt', 'whhore', 'slluut', 'cummm', 'raaped']) {
      assert.strictEqual(checkWord(word, []), 'banned', word);
    }
  });

  it('collapses after undoing digit swaps too', () => {
    for (const word of ['sh1iit', 'a55s', 'tw4t', 'w4nk', 'fuuuck']) {
      assert.strictEqual(checkWord(word, []), 'banned', word);
    }
  });

  it('does not treat a word with nothing stretched as a stretched one', () => {
    // "as" is not "ass", and "pas" is not "pass".
    for (const word of ['as', 'is', 'us', 'cu']) {
      assert.strictEqual(checkWord(word, []), null, word);
    }
  });

  it('leaves ordinary words alone, including ones that sit near a banned one', () => {
    const fine = [
      'class', 'grape', 'grapes', 'drape', 'scrape', 'therapeutic', 'assist', 'assess', 'assessed', 'assessment',
      'access', 'address', 'success', 'passenger', 'bass', 'mass', 'kiss', 'boss', 'glass', 'cocktail', 'peacock',
      'dickens', 'analysis', 'canal', 'cucumber', 'sussex', 'essex', 'torpedo', 'pedometer', 'pedal', 'pedestrian',
      'wankel', 'atwater', 'rapping', 'rapped', 'rapid', 'shiitake', 'snazzier', 'whittler', 'poorness', 'annals',
      'pizza', 'coffee', 'balloon', 'committee', 'bookkeeper', 'mississippi', 'cheese', 'tweet',
    ];
    for (const word of fine) {
      assert.strictEqual(checkWord(word, []), null, word);
    }
  });
});

describe('the moderators\' own list (parseBannedList)', () => {
  it('reads words split by commas, spaces and new lines, in any case', () => {
    const list = parseBannedList('Spoiler, voldemort\nhunter2;  Karen');
    for (const word of ['spoiler', 'voldemort', 'hunter2', 'karen', 'SPOILER']) {
      assert.strictEqual(checkWord(word, [], list), 'banned', word);
    }
    assert.strictEqual(checkWord('pizza', [], list), null);
  });

  it('a plain word bans that whole word, with digit swaps and stretched spellings', () => {
    const list = parseBannedList('karen');
    assert.strictEqual(checkWord('k4ren', [], list), 'banned');
    assert.strictEqual(checkWord('kaaren', [], list), 'banned');
    assert.strictEqual(checkWord('karens', [], list), null);
    assert.strictEqual(checkWord('karenina', [], list), null);
  });

  it('a word ending or wrapped in * bans it anywhere inside a word', () => {
    const list = parseBannedList('spoil*\n*lord*');
    assert.strictEqual(checkWord('spoiler', [], list), 'banned');
    assert.strictEqual(checkWord('overlords', [], list), 'banned');
    assert.strictEqual(checkWord('spoons', [], list), null);
  });

  it('a part needs at least 3 characters, and junk is ignored', () => {
    const list = parseBannedList('ab*, z*, !!!, two words, a, way-too-long-' + 'x'.repeat(30) + ', ünï');
    assert.strictEqual(checkWord('abacus', [], list), null);
    assert.strictEqual(checkWord('zebra', [], list), null);
    // "two words" is two plain entries.
    assert.strictEqual(checkWord('two', [], list), 'banned');
    assert.strictEqual(checkWord('words', [], list), 'banned');
  });

  it('an empty, missing or non-text setting bans nothing extra', () => {
    for (const text of ['', '   ', undefined, null]) {
      assert.strictEqual(checkWord('pizza', [], parseBannedList(text)), null);
    }
  });

  it('reads at most the first 500 entries', () => {
    const many = Array.from({ length: 600 }, (_, i) => `word${String(i).padStart(3, '0')}`).join(' ');
    const list = parseBannedList(many);
    assert.strictEqual(checkWord('word499', [], list), 'banned');
    assert.strictEqual(checkWord('word500', [], list), null);
  });

  it('never loosens the built-in list', () => {
    const list = parseBannedList('pizza');
    assert.strictEqual(checkWord('fuck', [], list), 'banned');
    assert.strictEqual(checkWord('pizza', [], list), 'banned');
  });
});

describe('the moderators\' list reaches every pitch', () => {
  const base = { a: 'cats', b: 'dogs' };
  const list = parseBannedList('spoiler');

  it('refuses the word in a request, and says why', () => {
    assert.deepStrictEqual(
      checkPitchInput({ ...base, metric: 'wordCount:week:more:spoiler' }, list),
      { ok: false, problem: 'word', word: 'banned' }
    );
    assert.strictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:spoiler' }, list), null);
    // Without the list (the browser) it passes; the server is what has the list.
    assert.notStrictEqual(cleanPitch({ ...base, metric: 'wordCount:week:more:spoiler' }), null);
  });

  it('drops an already-posted comment once its word is added to the list', () => {
    const comment = formatPitch({ ...base, metric: 'wordCount:month:more:spoiler' });
    assert.notStrictEqual(parsePitch(comment), null);
    assert.strictEqual(parsePitch(comment, list), null);
    assert.notStrictEqual(parsePitch(formatPitch({ ...base, metric: 'wordCount:month:more:pizza' }), list), null);
  });

  it('a hand-typed stretched built-in word is dropped too', () => {
    assert.strictEqual(parsePitch('r/cats vs r/dogs\n\nJudged on: Word count · fuuuck · past week · higher wins'), null);
  });
});

describe('the moderators\' allow-list (parseAllowedList)', () => {
  it('reads whole words split by commas, spaces and new lines, in any case, once each', () => {
    assert.deepStrictEqual(parseAllowedList('Scunthorpe, hello\nhello;  R2D2'), ['scunthorpe', 'hello', 'r2d2']);
  });

  it('ignores wildcards and anything that is not a word the form accepts', () => {
    assert.deepStrictEqual(parseAllowedList('ass*, *fuck, a, !!!, ünï, way-too-long-' + 'x'.repeat(30) + ', ok'), ['ok']);
    for (const text of ['', '   ', undefined, null]) {
      assert.deepStrictEqual(parseAllowedList(text), []);
    }
  });

  it('reads at most the first 500 entries', () => {
    const many = Array.from({ length: 600 }, (_, i) => `word${String(i).padStart(3, '0')}`).join(' ');
    const words = parseAllowedList(many);
    assert.strictEqual(words.length, 500);
    assert.ok(words.includes('word499') && !words.includes('word500'));
  });
});

describe('the allow-list wins over a ban', () => {
  it('lets through a built-in word the moderator allowed', () => {
    const list = parseBannedList('', 'scunthorpe, sex');
    assert.strictEqual(checkWord('scunthorpe', [], list), null);
    assert.strictEqual(checkWord('SEX', [], list), null);
    // Without the allow-list both are refused.
    assert.strictEqual(checkWord('scunthorpe', []), 'banned');
    assert.strictEqual(checkWord('sex', []), 'banned');
  });

  it('lets through a word the moderators\' own list bans, even one they banned by part', () => {
    const list = parseBannedList('spoil*, karen', 'spoiler, karen');
    assert.strictEqual(checkWord('spoiler', [], list), null);
    assert.strictEqual(checkWord('karen', [], list), null);
    // Other words the part catches stay banned.
    assert.strictEqual(checkWord('spoilsport', [], list), 'banned');
  });

  it('allows only the word as typed, not a swapped or stretched spelling of it', () => {
    const list = parseBannedList('', 'sex');
    assert.strictEqual(checkWord('sex', [], list), null);
    assert.strictEqual(checkWord('s3x', [], list), 'banned');
    assert.strictEqual(checkWord('seex', [], list), 'banned');
    // And allowing one word does not allow another that contains it.
    assert.strictEqual(checkWord('fuck', [], parseBannedList('', 'fucker')), 'banned');
    assert.strictEqual(checkWord('fucker', [], parseBannedList('', 'fucker')), null);
  });

  it('leaves every other check alone', () => {
    const list = parseBannedList('', 'sex, cats, a, long' + 'x'.repeat(30));
    assert.strictEqual(checkWord('cats', ['cats', 'dogs'], list), 'name');
    assert.strictEqual(checkWord('a', [], list), 'short');
    assert.strictEqual(checkWord('s e x', [], list), 'chars');
    assert.strictEqual(checkWord('', [], list), 'empty');
  });

  it('an empty allow-list changes nothing', () => {
    assert.strictEqual(checkWord('fuck', [], parseBannedList('', '')), 'banned');
    assert.strictEqual(checkWord('pizza', [], parseBannedList('pizza', undefined)), 'banned');
  });

  it('reaches every pitch: the request, and a hand-typed comment', () => {
    const base = { a: 'cats', b: 'dogs' };
    const list = parseBannedList('', 'scunthorpe');
    const metric = 'wordCount:week:more:scunthorpe';
    assert.deepStrictEqual(checkPitchInput({ ...base, metric }), { ok: false, problem: 'word', word: 'banned' });
    assert.strictEqual(checkPitchInput({ ...base, metric }, list).ok, true);
    const comment = formatPitch({ ...base, metric });
    assert.strictEqual(parsePitch(comment), null);
    assert.strictEqual(parsePitch(comment, list)?.metric, metric);
  });
});
