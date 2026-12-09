import { useEffect, useState } from 'react';
import { showLoginPrompt } from '@devvit/web/client';
import { BATTLES_PER_DAY } from '../../shared/game';
import { Reveal } from '../reveal';
import { preloadSounds } from '../sound';
import { AppFooter, AppHeader } from './app-chrome';
import { Ask } from './ask';
import { Result } from './result';
import { ClosedEdition, Loading, LoadError } from './status-screens';
import { SubmitPicks } from './submit-picks';
import { useGame } from './use-game';

export const App = () => {
  const {
    state,
    error,
    picks,
    busy,
    playError,
    revealing,
    setRevealing,
    updateState,
    retry,
    submit,
    lock,
  } = useGame();

  // True once the player has watched the reveal in this page load, so a rank-up
  // is celebrated right after playing and not every time the post is reopened.
  const [justPlayed, setJustPlayed] = useState(false);

  // "How to play", opened from the result's More panel: the first battle again,
  // with the guide and nothing saved.
  const [practicing, setPracticing] = useState(false);
  const setPractice = (on: boolean) => {
    setPracticing(on);
    window.scrollTo(0, 0);
  };

  // Fetch the sound clips once the first screen is up, so they never compete with it.
  const loaded = state !== null;
  useEffect(() => {
    if (loaded) void preloadSounds();
  }, [loaded]);

  let body;
  if (error) {
    body = <LoadError message={error} onRetry={retry} />;
  } else if (!state) {
    body = <Loading />;
  } else if (state.mine && revealing) {
    body = (
      <Reveal
        state={state}
        onDone={() => {
          setRevealing(false);
          setJustPlayed(true);
          window.scrollTo(0, 0);
        }}
      />
    );
  } else if (state.mine && practicing) {
    body = (
      <Ask
        key="practice"
        state={state}
        index={0}
        busy={false}
        onLock={() => undefined}
        practice={{ onExit: () => setPractice(false) }}
      />
    );
  } else if (state.mine) {
    body = (
      <Result
        state={state}
        onState={updateState}
        justPlayed={justPlayed}
        onPractice={() => setPractice(true)}
      />
    );
  } else if (state.closed) {
    body = <ClosedEdition state={state} />;
  } else if (picks.length >= BATTLES_PER_DAY) {
    // All answers exist but the server has not accepted them (failed play or a
    // draft reloaded on reopen): offer a retry instead of rendering a missing battle.
    body = (
      <SubmitPicks
        busy={busy}
        loggedOut={playError?.loggedOut ?? false}
        message={playError?.message ?? null}
        onSubmit={() => submit(picks)}
        onLogin={() => showLoginPrompt()}
      />
    );
  } else {
    body = (
      <Ask
        key={picks.length}
        state={state}
        index={picks.length}
        busy={busy}
        onLock={lock}
      />
    );
  }

  // Hidden while the player is answering; shown on results, closed and error screens.
  const showReportLink = Boolean(error) || playError !== null || Boolean(state?.mine) || Boolean(state?.closed);

  const screenKey = error
    ? 'error'
    : !state
      ? 'loading'
      : state.mine
        ? revealing
          ? 'reveal'
          : practicing
            ? 'practice'
            : 'results'
        : state.closed
          ? 'closed'
          : picks.length >= BATTLES_PER_DAY
            ? 'submit'
            : `ask-${picks.length}`;

  return (
    <main
      className={
        state?.mine && !revealing && !practicing
          ? 'app stage'
          : screenKey.startsWith('ask-') || ['practice', 'reveal', 'error', 'closed', 'submit', 'loading'].includes(screenKey)
            ? 'app play'
            : 'app'
      }
    >
      <AppHeader finished={Boolean(state?.mine) && !revealing && !practicing} />
      <div className="page-transition" key={screenKey}>
        {body}
      </div>
      <AppFooter showReportLink={showReportLink} />
    </main>
  );
};
