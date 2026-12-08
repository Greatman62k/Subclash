import { useState } from 'react';
import { navigateTo } from '@devvit/web/client';
import type { GameState } from '../../../shared/game';
import { PITCH_MASTER_NAME, isPitchMaster } from '../../../shared/game';
import { pitchRecordLine, pitchStatusText, redditUrl } from '../../format';
import { Pitch } from '../pitch';

type PitchCardProps = {
  state: GameState;
  canPost: boolean;
  onState: (state: GameState) => void;
};

/**
 * The pitch loop on the result screen: an invitation to pitch a rivalry, then,
 * once one is sent, where it stands (waiting, picked, or not picked).
 */
export const PitchCard = ({ state, canPost, onState }: PitchCardProps) => {
  const [pitching, setPitching] = useState(false);
  const sent = state.pitch !== null || state.pitched;
  if (!sent && !canPost) {
    return null;
  }
  const status = pitchStatusText(state.pitch, state.closed);
  const record = pitchRecordLine(state.pitchStats);
  return (
    <section className="pitch-invite" aria-label="Pitch a future rivalry">
      {sent ? (
        <div className={status.picked ? 'card pitch done picked' : 'card pitch done'}>
          <h2 className="card-title">{status.title}</h2>
          <p className="sub">{status.body}</p>
          {state.pitch ? (
            <div className="pitch-links">
              <button
                className="btn secondary"
                onClick={() => navigateTo(redditUrl(state.subreddit, state.postId, state.pitch?.commentId))}
              >
                See your pitch
              </button>
              {state.pitch.ranPostId ? (
                <button
                  className="btn secondary"
                  onClick={() => navigateTo(redditUrl(state.subreddit, state.pitch?.ranPostId ?? state.postId))}
                >
                  See edition #{state.pitch.ranIn}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : pitching ? (
        <Pitch
          state={state}
          onDone={(next) => {
            onState(next);
            setPitching(false);
          }}
        />
      ) : (
        <button className="btn secondary" onClick={() => setPitching(true)}>
          Pitch a rivalry for tomorrow
        </button>
      )}
      {record ? <p className="pitch-record">{record}</p> : null}
      {isPitchMaster(state.pitchStats.picked) ? (
        <p className="pitch-master" aria-label={`${PITCH_MASTER_NAME} badge earned`}>
          {PITCH_MASTER_NAME}
        </p>
      ) : null}
    </section>
  );
};
