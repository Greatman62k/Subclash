import { showToast } from '@devvit/web/client';
import type { GameState, MyResult } from '../../../shared/game';
import { cardText } from '../../../shared/game';
import { personaFor } from '../../format';
import { shareResult } from '../../share';
import { playNope, playSound } from '../../sound';

type SharePitchProps = {
  state: GameState;
  mine: MyResult;
};

/** The share-card button. The pitch invitation lives in `PitchCard`, up front. */
export const SharePitch = ({ state, mine }: SharePitchProps) => {
  const persona = personaFor(mine);

  const shareCard = () => {
    const url = state.subreddit
      ? `https://www.reddit.com/r/${state.subreddit}/comments/${state.postId.replace(/^t3_/, '')}/`
      : '';
    void shareResult(
      `SubClash #${state.dayNumber}`,
      cardText(state.dayNumber, mine, persona.name, persona.covers ? [persona.covers] : []),
      url
    ).then((outcome) => {
      if (outcome === 'shared') {
        playSound('confirm');
        showToast('Your result is ready to share.');
      } else if (outcome === 'copied') {
        playSound('confirm');
        showToast('Result copied. Paste it anywhere.');
      } else if (outcome === 'failed') {
        playNope();
        showToast('Could not share that.');
      }
    });
  };

  return (
    <>
      <button className="btn secondary" onClick={shareCard}>
        Share my result card
      </button>
    </>
  );
};
