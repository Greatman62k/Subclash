// SubClash: the word a "word count" battle counts. Pure text helpers, no imports,
// shared by the metric registry, cleanPitch and the pitch form.

/** The shortest and longest word a pitch may count. */
export const WORD_MIN = 2;
export const WORD_MAX = 20;

const WORD_SHAPE = new RegExp(`^[a-z0-9]{${WORD_MIN},${WORD_MAX}}$`);

/** True for a lowercase word of letters and digits in the allowed length. No banned-word check. */
export const isWordShape = (word: string): boolean => WORD_SHAPE.test(word);

// ---------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------

/** Lowercase, accents removed ("Café" -> "cafe"), curly apostrophes made straight. */
const fold = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'");

/**
 * How many times a whole word appears in a title, ignoring case and accents.
 * A word is a run of letters and digits; an apostrophe stays inside it, so
 * "don't" is one word and does not count as "don", and "it's" is not "it".
 * A hyphen splits, so "well-known" counts for both "well" and "known".
 */
export const countWord = (title: string, word: string): number => {
  const target = fold(word);
  let count = 0;
  for (const token of fold(title).split(/[^\p{L}\p{N}']+/u)) {
    if (token.replace(/^'+|'+$/g, '') === target) {
      count += 1;
    }
  }
  return count;
};

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Words a pitch cannot count, because the word is printed in a public comment
 * before a moderator has approved the pitch. This is a starter list of common
 * profanity and a few hate and abuse terms; moderators add their own in the
 * app's "bannedWords" setting (see parseBannedList), so it does not need an
 * upload to change. Slurs are deliberately not spelled out here.
 *
 * Two kinds of entry: an exact word (matches that whole word only) and a part
 * (matches anywhere inside a word, so only list a part that no ordinary word
 * contains: "rape" would block "grape" and "therapeutic", "pedo" would block
 * "torpedo", "wank" would block "Wankel", "twat" would block "Atwater", which
 * is why those are listed as exact words and their forms).
 *
 * Every check also runs on the word with digit swaps undone ("sh1t") and with
 * repeated letters collapsed ("fuuuck", "fuuck"), see isBanned.
 */
const BUILT_IN_EXACT: readonly string[] = [
  'ass', 'asses', 'asshole', 'assholes', 'bastard', 'bastards', 'cock', 'cocks', 'dick', 'dicks',
  'pussy', 'pussies', 'tits', 'cum', 'anal', 'sex',
  'rape', 'raped', 'rapes', 'raping', 'rapist', 'rapists', 'incest',
  'twat', 'twats', 'wank', 'wanks', 'wanked', 'wanker', 'wankers', 'wanking',
  'pedo', 'pedos', 'paedo', 'paedos', 'pedophile', 'pedophiles', 'paedophile', 'paedophiles',
  'kkk', 'kys', 'suicide',
  '1488',
];
const BUILT_IN_PARTS: readonly string[] = [
  'fuck', 'shit', 'cunt', 'bitch', 'whore', 'slut', 'porn', 'nazi', 'hitler',
  'pedophil', 'paedophil',
];

/**
 * A list ready to match against: the exact words and parts, and their collapsed
 * forms. `allowed` is the moderators' allow-list: whole words that are never
 * refused as banned, whichever list bans them (see parseAllowedList).
 */
export type BannedList = {
  readonly exact: ReadonlySet<string>;
  readonly exactCollapsed: ReadonlySet<string>;
  readonly parts: readonly string[];
  readonly partsCollapsed: readonly string[];
  readonly allowed: ReadonlySet<string>;
};

/** "fuuuck" -> "fuck": every run of the same character becomes one. */
const collapse = (word: string): string => word.replace(/(.)\1+/g, '$1');

/** True when some character repeats straight after itself. */
const isStretched = (word: string): boolean => /(.)\1/.test(word);

export const compileBanned = (
  exact: Iterable<string>,
  parts: Iterable<string>,
  allowed: Iterable<string> = []
): BannedList => {
  const exactList = [...exact];
  const partList = [...parts];
  return {
    exact: new Set(exactList),
    exactCollapsed: new Set(exactList.map(collapse)),
    parts: partList,
    partsCollapsed: partList.map(collapse),
    allowed: new Set(allowed),
  };
};

const BUILT_IN: BannedList = compileBanned(BUILT_IN_EXACT, BUILT_IN_PARTS);

/** Common digit-for-letter swaps, so "sh1t" is read as "shit". */
const unleet = (word: string): string =>
  word.replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't');

/**
 * Real words whose collapsed spelling lands on a banned entry ("assess" becomes
 * "ases", which is "asses"; "rapping" becomes "raping"). They only escape the
 * collapsed comparison: a word that matches an entry directly is still banned.
 */
const COLLAPSE_EXEMPT: ReadonlySet<string> = new Set([
  'aas', 'annal', 'annals', 'assess', 'poorness', 'poornesses', 'rappe', 'rapped', 'rappee',
  'rappees', 'rappes', 'rapping', 'shiitake', 'shiitakes', 'snazzier', 'snazziest', 'snazzily',
  'snazziness', 'snazzinesses', 'whittler', 'whittlers',
]);

/**
 * Is the word on the list? An exact entry matches the word itself, or a
 * stretched spelling of it ("asss"). A stretched spelling is only compared
 * collapsed, so "as" is not "ass" (it has nothing stretched), while "fuuck" is
 * "fuck". A part matches anywhere in the word, collapsed or not.
 */
const isListed = (form: string, list: BannedList): boolean => {
  if (list.exact.has(form) || list.parts.some((part) => form.includes(part))) {
    return true;
  }
  if (COLLAPSE_EXEMPT.has(form)) {
    return false;
  }
  const flat = collapse(form);
  return (
    (isStretched(form) && list.exactCollapsed.has(flat)) ||
    list.partsCollapsed.some((part) => flat.includes(part))
  );
};

/**
 * Is the typed word refused as banned? A word on the moderators' allow-list is
 * never refused. Only the word exactly as typed is looked up there, so allowing
 * "scunthorpe" does not allow "5cunthorpe" or "scuuunthorpe": a swapped or
 * stretched spelling is a different word to the allow-list, and is still read
 * as what it imitates.
 */
const isBanned = (word: string, extra?: BannedList): boolean =>
  !(extra?.allowed.has(word) ?? false) &&
  [word, unleet(word)].some((form) => isListed(form, BUILT_IN) || (extra !== undefined && isListed(form, extra)));

/** The most entries read from each of the moderators' settings, so a pasted wall of text stays cheap. */
export const MODERATOR_BANNED_MAX = 500;

/**
 * Reads the moderators' "allowedWords" setting: whole words separated by
 * commas, spaces or new lines, in any case. Each one is exempt from the banned
 * check, the built-in list and the moderators' own alike, which is how a
 * moderator un-bans a word such as "scunthorpe", or one that their own "hell*"
 * entry catches. There are no wildcards: an entry with a * in it, or
 * anything else that is not a word the pitch form accepts, is ignored, so one
 * stray character cannot allow a whole family of words.
 */
export const parseAllowedList = (text: string | null | undefined): string[] => {
  const words = (text ?? '')
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter(Boolean)
    .slice(0, MODERATOR_BANNED_MAX)
    .filter(isWordShape);
  return [...new Set(words)];
};

/**
 * Reads the moderators' "bannedWords" setting: words separated by commas,
 * spaces or new lines, in any case. A plain word bans that whole word (and its
 * digit-swapped and stretched spellings). A word ending in * (or wrapped in
 * *) bans it anywhere inside a word, so "foo*" bans "foobar" too; a part
 * needs at least 3 characters. Anything else in the text is ignored. The second
 * argument is the text of the "allowedWords" setting (see parseAllowedList),
 * which wins over every ban.
 */
export const parseBannedList = (
  text: string | null | undefined,
  allowedText?: string | null
): BannedList => {
  const exact: string[] = [];
  const parts: string[] = [];
  const tokens = (text ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean).slice(0, MODERATOR_BANNED_MAX);
  for (const token of tokens) {
    const isPart = token.startsWith('*') || token.endsWith('*');
    const word = token.replace(/^\*+|\*+$/g, '');
    if (!isWordShape(word)) {
      continue;
    }
    if (!isPart) {
      exact.push(word);
    } else if (word.length >= 3) {
      parts.push(word);
    }
  }
  return compileBanned(exact, parts, parseAllowedList(allowedText));
};

export type WordProblem = 'empty' | 'chars' | 'short' | 'long' | 'banned' | 'name';

/**
 * Why a word cannot be counted, or null when it can. `names` are the two
 * community names of the pitch: a word may not be either of them. `extra` is
 * the moderators' own list; the browser does not have it, so the server
 * checks again with it.
 */
export const checkWord = (
  raw: string,
  names: readonly string[],
  extra?: BannedList
): WordProblem | null => {
  const word = raw.trim().toLowerCase();
  if (word === '') {
    return 'empty';
  }
  if (!/^[a-z0-9]+$/.test(word)) {
    return 'chars';
  }
  if (word.length < WORD_MIN) {
    return 'short';
  }
  if (word.length > WORD_MAX) {
    return 'long';
  }
  if (isBanned(word, extra)) {
    return 'banned';
  }
  if (names.some((name) => name.trim().toLowerCase() === word)) {
    return 'name';
  }
  return null;
};

/** What to tell the player. Never lists which words are banned. */
export const wordProblemText = (problem: WordProblem): string => {
  switch (problem) {
    case 'empty':
      return 'Type the word to count.';
    case 'chars':
      return 'One word, letters and digits only.';
    case 'short':
      return `Use at least ${WORD_MIN} characters.`;
    case 'long':
      return `Use at most ${WORD_MAX} characters.`;
    case 'banned':
      return "That word can't be used. Try another.";
    case 'name':
      return "The word can't be the name of either community.";
  }
};
