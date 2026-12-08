import { BATTLES_PER_DAY, chaseLine } from '../../shared/game';

type MarkProps = {
  /** goal: today's target. pitch: your pitched rivalry is on the card. */
  kind?: 'goal' | 'pitch';
};

/** A small drawn mark for the info chips. Replaces a text glyph, so it renders the same everywhere. */
export const ChaseMark = ({ kind = 'goal' }: MarkProps) => (
  <svg
    className="chase-mark"
    viewBox="0 0 16 16"
    width="14"
    height="14"
    aria-hidden="true"
    focusable="false"
  >
    {kind === 'goal' ? (
      <>
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2.5" fill="currentColor" />
      </>
    ) : (
      <>
        <path d="M3.5 1.5v13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M4.5 2.5h8.5l-2.2 3 2.2 3H4.5z" fill="currentColor" />
      </>
    )}
  </svg>
);

/** Today's one goal, shown before the first pick: titles are otherwise invisible until earned. */
export const Chase = () => (
  <p className="chase">
    <ChaseMark />
    {chaseLine(BATTLES_PER_DAY)}
  </p>
);
