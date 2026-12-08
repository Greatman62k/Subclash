import { useId } from 'react';
import { useInView } from '../use-in-view';
import { flameTier, streakLine } from './flame-tier';

// The streak flame, drawn in SVG so it needs no file. Bigger tiers add more to it: one tongue,
// then side tongues, then rising sparks, then a teal core. It only moves while it is on screen
// (`data-live`), and not at all under reduced motion; the still flame is the same drawing.
// An unplayed streak that is on the line burns low and gutters instead.

type FlameProps = {
  streak: number;
  /** The streak is on the line today: a low, guttering flame. */
  atRisk?: boolean;
  /** Light the flame with a pop, for right after the reveal. */
  ignite?: boolean;
};

/** The flame alone, for any place that already says what the streak is. */
export const StreakFlame = ({ streak, atRisk = false, ignite = false }: FlameProps) => {
  const [ref, live] = useInView<HTMLSpanElement>();
  const raw = useId();
  const id = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  const tier = flameTier(streak);
  if (!tier) {
    return null;
  }
  const side = tier !== 'ember';
  const sparks = tier === 'blaze' || tier === 'inferno';
  return (
    <span
      ref={ref}
      className={`flame ${tier}${atRisk ? ' risk' : ''}${ignite ? ' ignite' : ''}`}
      data-live={live ? 'true' : 'false'}
      aria-hidden="true"
    >
      <svg viewBox="-4 -8 40 48" focusable="false">
        <defs>
          <linearGradient id={`${id}-o`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffc94d" />
            <stop offset="0.5" stopColor="#ff7a35" />
            <stop offset="1" stopColor="#e0342a" />
          </linearGradient>
          <linearGradient id={`${id}-i`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={tier === 'inferno' ? '#e6fff9' : '#fff6b8'} />
            <stop offset="1" stopColor={tier === 'inferno' ? '#3ef0d0' : '#ffc94d'} />
          </linearGradient>
        </defs>
        {side ? (
          <>
            <path
              className="f-tongue f-right"
              fill={`url(#${id}-o)`}
              d="M24 13 C25.6 17 28.4 19.5 28.2 24 C28 27.4 25 28 24 25.6 C23 23 24.6 18.5 24 13 Z"
            />
            <path
              className="f-tongue f-left"
              fill={`url(#${id}-o)`}
              d="M8 15 C6.8 18.4 4.2 20.6 4.4 24.4 C4.6 27.4 7.4 27.8 8.2 25.6 C9 23.4 7.6 19 8 15 Z"
            />
          </>
        ) : null}
        <path
          className="f-outer"
          fill={`url(#${id}-o)`}
          d="M16 1.5 C16.6 8 25.5 12.5 25.5 25 C25.5 33.5 21.5 38.5 16 38.5 C10.5 38.5 6.5 33.5 6.5 25.5 C6.5 20.5 9 17.5 11.2 14.5 C11.6 18.2 13 19.8 14.6 20 C13.4 13.5 13.6 6.5 16 1.5 Z"
        />
        <path
          className="f-inner"
          fill={`url(#${id}-i)`}
          d="M16 19 C16.6 23 20.5 25.5 20.5 30.2 C20.5 34 18.6 36.3 16 36.3 C13.4 36.3 11.5 34 11.5 30.4 C11.5 27.4 14 25.8 14.6 23 C15.3 23.8 15.8 21.5 16 19 Z"
        />
        {sparks ? (
          <>
            <circle className="f-spark s1" cx="7" cy="2" r="1.2" fill="#ffd35c" />
            <circle className="f-spark s2" cx="26" cy="-1" r="1" fill="#ff9a4d" />
            <circle className="f-spark s3" cx="18" cy="-4" r="0.9" fill="#fff0a6" />
          </>
        ) : null}
      </svg>
    </span>
  );
};

/** A flame with its streak and what is next for it, as one row. */
export const StreakChip = ({ streak, ignite = false, className = '' }: { streak: number; ignite?: boolean; className?: string }) => {
  if (flameTier(streak) === null) {
    return null;
  }
  const { title, hint } = streakLine(streak);
  return (
    <div className={`streak-chip ${className}`.trim()}>
      <StreakFlame streak={streak} ignite={ignite} />
      <span className="streak-text">
        <strong>{title}</strong>
        <span>{hint}</span>
      </span>
    </div>
  );
};
