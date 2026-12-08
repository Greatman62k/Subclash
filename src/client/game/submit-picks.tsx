import { BATTLES_PER_DAY } from '../../shared/game';
import { StatusEmblem } from '../ui';

type SubmitPicksProps = {
  busy: boolean;
  loggedOut: boolean;
  message: string | null;
  onSubmit: () => void;
  onLogin: () => void;
};

/** Shown when all picks are saved but the play has not been accepted by the server yet. */
export const SubmitPicks = ({ busy, loggedOut, message, onSubmit, onLogin }: SubmitPicksProps) => (
  <section className="screen status submit">
    <StatusEmblem kind="saved" />
    <ol className="steps saved" aria-label={`${BATTLES_PER_DAY} of ${BATTLES_PER_DAY} picks saved`}>
      {Array.from({ length: BATTLES_PER_DAY }, (_, i) => (
        <li key={i} className="step done" />
      ))}
    </ol>
    <p className="kicker">Your picks are saved</p>
    <h1 className="question">
      {loggedOut ? 'Log in to reveal the numbers.' : 'One step left: reveal the numbers.'}
    </h1>
    <p className="sub">
      {loggedOut
        ? 'You need a Reddit account to lock in your picks. Your three answers are kept on this device.'
        : 'Your three answers are kept on this device until they are submitted.'}
    </p>
    {message ? <p className="notice" role="alert">{message}</p> : null}
    {loggedOut ? (
      <button className="btn" onClick={onLogin}>Log in to Reddit</button>
    ) : null}
    <button className={loggedOut ? 'btn ghost' : 'btn'} disabled={busy} onClick={onSubmit}>
      {busy ? 'Fetching numbers...' : loggedOut ? "I've logged in, try again" : 'Reveal the numbers'}
    </button>
  </section>
);
