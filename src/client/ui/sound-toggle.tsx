import { setMuted, unlockAudio, useMuted } from '../sound';

/** The sound on/off button. Turning sound on is a tap, so it also readies the audio. */
export const SoundToggle = () => {
  const muted = useMuted();
  return (
    <button
      className="sound-toggle"
      type="button"
      aria-label="Sound"
      aria-pressed={!muted}
      title={muted ? 'Sound is off' : 'Sound is on'}
      onClick={() => {
        if (muted) unlockAudio();
        setMuted(!muted);
      }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor" />
        {muted ? (
          <path d="M16 9.5l5 5M21 9.5l-5 5" />
        ) : (
          <>
            <path d="M15.5 9a4 4 0 0 1 0 6" />
            <path d="M18 6.5a7.5 7.5 0 0 1 0 11" />
          </>
        )}
      </svg>
    </button>
  );
};
