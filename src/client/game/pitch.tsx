import { useEffect, useMemo, useState } from 'react';
import type { Direction, GameState, StatId, Window } from '../../shared/game';
import { DIRECTION_OPTIONS, STAT_OPTIONS, SUGGESTED_COMMUNITIES, WINDOW_OPTIONS, WORD_MAX, checkWord, communityReasonText, formatPitch, infoFor, metricIdFor, parseBannedList, suggestCommunities, wordProblemText } from '../../shared/game';
import { fetchAllowedWords, fetchCommunities, postPitch } from '../api';
import { postFailure } from '../errors';
import { playNope, playSound } from '../sound';
import { errorMessage } from '../format';
import { CommentPreview } from '../ui';
import { copy } from './actions';
import { useCommunityCheck, type FieldCheck } from './community-check';

/** The line under a community field: checking, eligible, or why not. */
const FieldStatus = ({ check }: { check: FieldCheck }) => {
  if (check.state === 'checking') {
    return <span className="field-status wait" role="status">Checking…</span>;
  }
  if (check.state === 'ok') {
    return <span className="field-status ok" role="status">r/{check.name} can fight</span>;
  }
  if (check.state === 'bad') {
    return <span className="field-status bad" role="status">{communityReasonText(check.reason)}</span>;
  }
  return null;
};

type PitchProps = {
  state: GameState;
  onDone: (state: GameState) => void;
};

export const Pitch = ({ state, onDone }: PitchProps) => {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [stat, setStat] = useState<StatId>('bestPost');
  const [timeWindow, setTimeWindow] = useState<Window>('week');
  const [direction, setDirection] = useState<Direction>('more');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  // `canCopy` is only true when the server says nothing was posted and posting as the player is unavailable.
  const [error, setError] = useState<{ message: string; canCopy: boolean } | null>(null);
  const [active, setActive] = useState<'a' | 'b'>('a');
  // Names other players pitched successfully: fetched once per session.
  const [learned, setLearned] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void fetchCommunities().then((names) => {
      if (live) setLearned(names);
    });
    return () => {
      live = false;
    };
  }, []);
  // Words the moderators allow, which the built-in list would otherwise refuse.
  const [allowedWords, setAllowedWords] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void fetchAllowedWords().then((words) => {
      if (live) setAllowedWords(words);
    });
    return () => {
      live = false;
    };
  }, []);
  const allowList = useMemo(() => parseBannedList('', allowedWords.join(' ')), [allowedWords]);
  const option = STAT_OPTIONS.find((candidate) => candidate.id === stat);
  const windowed = option?.windowed ?? true;
  const needsWord = option?.needsWord ?? false;
  const wordText = word.trim().toLowerCase();
  const metric = metricIdFor({ stat, window: timeWindow, direction, ...(needsWord ? { word: wordText } : {}) });
  const draft = { a: a.replace(/^\/?r\//i, ''), b: b.replace(/^\/?r\//i, ''), metric };
  const namePattern = /^[A-Za-z0-9_]{3,21}$/;
  // Communities known to be eligible today: no lookup is needed for these.
  // Keyed by the names themselves, not by the arrays: a background refresh
  // hands over new arrays with the same names, and a new set would restart the
  // pause before a name is looked up.
  const knownKey = [
    ...state.battles.flatMap((battle) => [battle.a, battle.b]),
    ...state.war.map((entry) => entry.name),
    ...learned,
  ].map((name) => name.toLowerCase()).sort().join(' ');
  const known = useMemo(() => new Set(knownKey.split(' ').filter((name) => name !== '')), [knownKey]);
  const checkA = useCommunityCheck(draft.a, known);
  const checkB = useCommunityCheck(draft.b, known);
  // The server checks the word again, with the moderators' banned words too; this only saves the round trip.
  const wordProblem = needsWord ? checkWord(wordText, [draft.a, draft.b], allowList) : null;
  const valid = namePattern.test(draft.a.trim()) && namePattern.test(draft.b.trim()) && draft.a.trim().toLowerCase() !== draft.b.trim().toLowerCase()
    && checkA.state !== 'bad' && checkB.state !== 'bad' && wordProblem === null;

  // Suggestions come from communities the game already knows (today's battles,
  // the standings, the curated rivalries) and are matched on the device, so
  // typing never calls the server or Reddit.
  const pool = [
    ...state.battles.flatMap((battle) => [battle.a, battle.b]),
    ...state.war.map((entry) => entry.name),
    ...learned,
    ...SUGGESTED_COMMUNITIES,
  ];
  const typed = active === 'a' ? a : b;
  const other = active === 'a' ? b : a;
  const suggestions = suggestCommunities(typed, pool, other);
  const choose = (name: string) => (active === 'a' ? setA(name) : setB(name));

  const submit = () => {
    setBusy(true);
    setError(null);
    postPitch(draft)
      .then((next) => {
        playSound('confirm');
        onDone(next);
      })
      .catch((e: unknown) => {
        playNope();
        const failure = postFailure(e);
        setError({
          message: failure === 'unsure'
            ? "We couldn't confirm that your pitch was posted. Look in the comments, and try again if it isn't there."
            : errorMessage(e),
          canCopy: failure === 'not-enabled',
        });
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="card pitch">
      <h2 className="card-title">Pitch tomorrow's rivalry</h2>
      <p className="sub">
        Any two public, safe-for-work communities. The highest-scoring eligible pitch still needs moderator approval before it can fight tomorrow.
      </p>
      <div className="field-row">
        <label className="field">
          <span>Community A</span>
          <input
            value={a}
            maxLength={21}
            placeholder="cats"
            autoCapitalize="none"
            onFocus={() => setActive('a')}
            onChange={(e) => setA(e.target.value)}
          />
          <FieldStatus check={checkA} />
        </label>
        <label className="field">
          <span>Community B</span>
          <input
            value={b}
            maxLength={21}
            placeholder="dogs"
            autoCapitalize="none"
            onFocus={() => setActive('b')}
            onChange={(e) => setB(e.target.value)}
          />
          <FieldStatus check={checkB} />
        </label>
      </div>
      {suggestions.length > 0 ? (
        <div className="chips suggestions" role="group" aria-label={`Suggestions for Community ${active.toUpperCase()}`}>
          {suggestions.map((name) => (
            <button key={name} type="button" className="chip" onClick={() => choose(name)}>
              r/{name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="field">
        <span>Judged on</span>
        <div className="chips" role="radiogroup" aria-label="Judged on">
          {STAT_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={stat === option.id}
              className={stat === option.id ? 'chip on' : 'chip'}
              onClick={() => setStat(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {needsWord ? (
        <label className="field">
          <span>Word to count</span>
          <input
            value={word}
            maxLength={WORD_MAX}
            placeholder="pizza"
            inputMode="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby="word-status"
            onChange={(e) => setWord(e.target.value.replace(/[^A-Za-z0-9]/g, ''))}
          />
          <span id="word-status" className={wordProblem === null ? 'field-status ok' : 'field-status wait'} role="status">
            {wordProblem === null
              ? `Counts each time a title says the whole word "${wordText}", any capitals.`
              : wordProblemText(wordProblem)}
          </span>
        </label>
      ) : null}
      {windowed ? (
        <div className="field">
          <span>Time window</span>
          <div className="chips" role="radiogroup" aria-label="Time window">
            {WINDOW_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={timeWindow === option.id}
                className={timeWindow === option.id ? 'chip on' : 'chip'}
                onClick={() => setTimeWindow(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="field">
        <span>Who wins</span>
        <div className="chips" role="radiogroup" aria-label="Who wins">
          {DIRECTION_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={direction === option.id}
              className={direction === option.id ? 'chip on' : 'chip'}
              onClick={() => setDirection(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <p className="sub">{infoFor(metric)?.question}</p>
      <p className="preview-label" id="pitch-preview-label">
        This exact comment goes up as u/{state.username}. If Reddit has not enabled posting for this app yet, it is copied so you can paste it.
      </p>
      {valid ? (
        <CommentPreview
          text={formatPitch({ a: draft.a.trim(), b: draft.b.trim(), metric })}
          labelledBy="pitch-preview-label"
        />
      ) : null}
      <p className="sub">Posting is optional. A moderator must approve the pitch before it can be selected. If it becomes a future battle, deleting this pitch comment later also removes that battle post.</p>
      {error ? <p className="notice" role="alert">{error.message}</p> : null}
      <button className="btn" disabled={!valid || busy} onClick={submit}>
        {busy ? 'Checking both communities...' : 'Post my pitch'}
      </button>
      {error?.canCopy ? (
        <button
          className="btn ghost"
          onClick={() =>
            void copy(
              formatPitch({ a: draft.a.trim(), b: draft.b.trim(), metric }),
              'Pitch copied. Paste it in the comments.'
            )
          }
        >
          Copy it and post it myself
        </button>
      ) : null}
    </div>
  );
};
