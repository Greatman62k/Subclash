import { useState } from 'react';
import { showToast } from '@devvit/web/client';
import { subscribeToSubreddit } from '../../api';
import { playNope, playSound } from '../../sound';
import { errorMessage } from '../../format';
import { useInView } from '../../use-in-view';

/** Optional: subscribe to the subreddit that hosts the daily clash. */
export const JoinBanner = ({ subreddit }: { subreddit: string }) => {
  const [subscribing, setSubscribing] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [subscribeError, setSubscribeError] = useState<string | null>(null);
  // The glow and the bounce run only while the button is on screen and still worth tapping.
  const [glowRef, onScreen] = useInView<HTMLDivElement>();
  const live = onScreen && !subscribing && !subscribed;

  return (
    <div className="join">
      <div className="join-copy">
        <p className="join-title">New clash every day in r/{subreddit}</p>
        <p className="join-note">
          Optional: subscribe to see new clashes in your home feed.
        </p>
      </div>
      <div className="join-actions">
        <div
          className="join-glow"
          ref={glowRef}
          data-live={live ? 'true' : 'false'}
        >
          <span className="join-ring" aria-hidden="true" />
          <button
            className="btn secondary"
            disabled={subscribing || subscribed}
            onClick={() => {
              setSubscribing(true);
              setSubscribeError(null);
              subscribeToSubreddit()
                .then(() => {
                  setSubscribed(true);
                  playSound('confirm');
                  showToast(`Subscribed to r/${subreddit}.`);
                })
                .catch((e: unknown) => {
                  playNope();
                  setSubscribeError(errorMessage(e));
                })
                .finally(() => setSubscribing(false));
            }}
          >
            {subscribed
              ? 'Subscribed'
              : subscribing
                ? 'Subscribing…'
                : 'Subscribe'}
          </button>
        </div>
      </div>
      {subscribeError ? <p className="notice">{subscribeError}</p> : null}
    </div>
  );
};
