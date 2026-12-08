import { useState } from 'react';
import { showLoginPrompt, showToast } from '@devvit/web/client';
import type { GameState, MyResult } from '../../../shared/game';
import { TAKE_MAX, cleanTake, shareText } from '../../../shared/game';
import { chartLine } from '../../../shared/chart';
import { postComment } from '../../api';
import { postFailure } from '../../errors';
import { playNope, playSound, unlockAudio } from '../../sound';
import { errorMessage } from '../../format';
import { CommentPreview } from '../../ui';
import { copy } from '../actions';

type PostResultProps = {
  state: GameState;
  mine: MyResult;
  onState: (state: GameState) => void;
};

/** Post the result as a comment, with an optional one-line hot take. */
export const PostResult = ({ state, mine, onState }: PostResultProps) => {
  const [busy, setBusy] = useState(false);
  const [postedNow, setPostedNow] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [take, setTake] = useState('');
  const [composing, setComposing] = useState(false);
  const placement = chartLine(state.chart);
  // Posted in this session, or on an earlier visit (the server remembers).
  const shared = postedNow || state.posted;

  const share = () => {
    unlockAudio();
    setBusy(true);
    setNote(null);
    postComment({ take: cleanTake(take) })
      .then((next) => {
        setPostedNow(true);
        onState(next);
        playSound('confirm');
        showToast('Your result is in the comments.');
      })
      .catch((e: unknown) => {
        const failure = postFailure(e);
        if (failure === 'not-enabled') {
          // Nothing was posted and posting as the player isn't available yet,
          // so hand them the text.
          void copy(
            shareText(state.dayNumber, mine, take, placement),
            "Couldn't post it for you, so it's copied. Paste it in the comments."
          );
        } else if (failure === 'login') {
          setNote('Log in to Reddit to post your result.');
          showLoginPrompt();
        } else if (failure === 'unsure') {
          playNope();
          // The comment may already be up, so do not offer a copy to paste:
          // that would be a second one. Posting again is safe, the server checks first.
          setNote("We couldn't confirm that your result was posted. Look in the comments, and tap Post again if it isn't there.");
        } else {
          playNope();
          setNote(errorMessage(e));
        }
      })
      .finally(() => setBusy(false));
  };

  if (!composing) {
    return (
      <button className="btn" disabled={shared} onClick={() => setComposing(true)}>
        {shared ? 'Result posted in the comments' : 'Post my result'}
      </button>
    );
  }

  return (
    <div className="card compose">
      <h2 className="card-title">Preview your post</h2>
      <label className="field">
        <span>Your hot take (optional)</span>
        <input
          value={take}
          maxLength={TAKE_MAX}
          placeholder="Defend your picks in one line"
          disabled={busy || shared}
          onChange={(e) => setTake(e.target.value)}
        />
      </label>
      <p className="preview-label" id="preview-label">
        This exact comment goes up as u/{state.username}. If Reddit has not enabled posting for this app yet, it is copied so you can paste it:
      </p>
      <CommentPreview
        text={shareText(state.dayNumber, mine, take, placement)}
        labelledBy="preview-label"
      />
      {note ? <p className="notice" role="alert">{note}</p> : null}
      <button className="btn" disabled={busy || shared} onClick={share}>
        {shared
          ? 'Posted. Go defend it in the comments'
          : busy
            ? 'Posting...'
            : 'Post my result'}
      </button>
      <button className="btn ghost" onClick={() => setComposing(false)}>
        Cancel
      </button>
    </div>
  );
};
