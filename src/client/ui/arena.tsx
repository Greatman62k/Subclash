/** Arena art for the result screen, all drawn in SVG so there is nothing to load. */

import { Mascot } from './mascot';
import type { MascotMood } from './mascot-mood';
import { tierOf, type MedalTier } from './tier';

const METAL: Record<MedalTier, string> = { hi: 'gold', mid: 'silver', lo: 'bronze' };

const stops = (id: string, colors: [string, string, string]) => (
  <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stopColor={colors[0]} />
    <stop offset="0.55" stopColor={colors[1]} />
    <stop offset="1" stopColor={colors[2]} />
  </linearGradient>
);

/** Shared gradients. Rendered once; every other graphic references them by id. */
export const ArenaDefs = () => (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
    <defs>
      {stops('rim-gold', ['#fff3a8', '#f5c542', '#9c6a0d'])}
      {stops('rim-silver', ['#ffffff', '#b4bfca', '#667381'])}
      {stops('rim-bronze', ['#f6c49b', '#c98150', '#74401c'])}
      {stops('face-gold', ['#f0bb3a', '#d99a1c', '#a8720f'])}
      {stops('face-silver', ['#a3afbc', '#7b8896', '#58636f'])}
      {stops('face-bronze', ['#c77a47', '#a65c32', '#80441f'])}
      <linearGradient id="ring-grad" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stopColor="#3ef0d0" />
        <stop offset="0.6" stopColor="#8be8a8" />
        <stop offset="1" stopColor="#ffc94d" />
      </linearGradient>
      <radialGradient id="burst">
        <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
        <stop offset="0.35" stopColor="#d9f6ff" stopOpacity="0.55" />
        <stop offset="1" stopColor="#7fd8ff" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="pipe" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#8d9aa8" />
        <stop offset="0.45" stopColor="#4a5663" />
        <stop offset="1" stopColor="#262e38" />
      </linearGradient>
    </defs>
  </svg>
);

export const Crown = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 60 38" aria-hidden="true">
    <path
      d="M5 31 L2 9 L18 20 L30 3 L42 20 L58 9 L55 31 Z"
      fill="url(#rim-gold)"
      stroke="#7a5208"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <rect x="5" y="31" width="50" height="5" rx="2" fill="url(#face-gold)" stroke="#7a5208" strokeWidth="1.5" />
    <circle cx="30" cy="22" r="2.6" fill="#ff6b64" />
  </svg>
);

type MedalProps = {
  points: number;
  /** The most the battle could pay; the Showdown's is double. Sets the tier. */
  max?: number;
  /** True for the Showdown, which wears a small x2. */
  showdown?: boolean;
  label: string;
  /** Inside a button that already carries the label, so the picture itself stays quiet. */
  decorative?: boolean;
};

/** One battle's score as a hex medal: gold from 80% of the battle's maximum, silver from 50%, bronze below. */
export const Medal = ({ points, max, showdown = false, label, decorative = false }: MedalProps) => {
  const tier = tierOf(points, max);
  const metal = METAL[tier];
  return (
    <svg
      className={`medal ${tier}`}
      viewBox="0 0 64 78"
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      {decorative ? null : <title>{label}</title>}
      <path d="M32 17 L59 31 L59 61 L32 76 L5 61 L5 31 Z" fill={`url(#rim-${metal})`} stroke="#1b1308" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M32 24 L53 35 L53 58 L32 70 L11 58 L11 35 Z" fill={`url(#face-${metal})`} stroke="rgba(0,0,0,0.35)" strokeWidth="1" />
      <path d="M32 24 L53 35 L32 41 L11 35 Z" fill="rgba(255,255,255,0.18)" />
      <text x="32" y="56" textAnchor="middle" className="medal-num">
        {points}
      </text>
      {showdown ? (
        <text x="55" y="26" textAnchor="middle" className="medal-x2">
          ×2
        </text>
      ) : null}
      {tier !== 'lo' ? (
        <g transform="translate(17 1) scale(0.5)">
          <path d="M5 31 L2 9 L18 20 L30 3 L42 20 L58 9 L55 31 Z" fill="url(#rim-gold)" stroke="#7a5208" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="5" y="31" width="50" height="5" rx="2" fill="url(#face-gold)" stroke="#7a5208" strokeWidth="2.4" />
        </g>
      ) : null}
    </svg>
  );
};

type ScoreRingProps = { shown: number; total: number; max: number };

/** The total inside a ring that fills as the count-up runs; crowned from half marks up. */
export const ScoreRing = ({ shown, total, max }: ScoreRingProps) => {
  const r = 56;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, shown / max));
  return (
    <div className="score-ring" role="img" aria-label={`${total} out of ${max} points`}>
      <svg className="ring-svg" viewBox="0 0 140 140" aria-hidden="true">
        <circle className="ring-track" cx="70" cy="70" r={r} />
        <circle
          className="ring-fill"
          cx="70"
          cy="70"
          r={r}
          strokeDasharray={`${c * frac} ${c}`}
          transform="rotate(-90 70 70)"
        />
      </svg>
      {total / max >= 0.5 ? <Crown className="ring-crown" /> : null}
      <p className="score-num" aria-hidden="true">
        {shown}
        <span className="score-out">/ {max}</span>
      </p>
    </div>
  );
};

/** A steel pipe with a teal cap and a red cap, and the two sides arcing into the middle. */
export const ArenaBolt = () => (
  <svg className="bolt" viewBox="0 0 360 64" preserveAspectRatio="none" aria-hidden="true">
    <rect x="22" y="22" width="316" height="20" rx="8" fill="url(#pipe)" stroke="#161b22" strokeWidth="2" />
    <rect x="3" y="14" width="40" height="36" rx="9" fill="#1f5d54" stroke="#63e6be" strokeWidth="3" />
    <rect x="317" y="14" width="40" height="36" rx="9" fill="#6b2326" stroke="#ff6b64" strokeWidth="3" />
    <g className="arc a" fill="none" stroke="#63e6be" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
      <polyline points="40,32 62,20 82,40 104,24 126,38 150,26 172,34 180,32" />
      <polyline points="40,34 70,44 96,28 120,42 148,32 180,32" strokeWidth="1.4" opacity="0.7" />
    </g>
    <g className="arc b" fill="none" stroke="#ff6b64" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
      <polyline points="320,32 298,44 278,24 256,40 234,26 210,38 188,30 180,32" />
      <polyline points="320,30 290,20 264,38 240,24 212,34 180,32" strokeWidth="1.4" opacity="0.7" />
    </g>
    <circle cx="180" cy="32" r="26" fill="url(#burst)" />
    <circle className="flash" cx="180" cy="32" r="9" fill="#fff" />
  </svg>
);

type EmblemKind = 'closed' | 'error' | 'saved' | 'loading';

/** The mascot's mood on each status screen. */
const EMBLEM_MOOD: Record<EmblemKind, MascotMood> = {
  closed: 'sleep',
  error: 'oops',
  saved: 'idle',
  loading: 'run',
};

/**
 * The medallion that heads the status screens: a steel ring around the mascot,
 * with a halo in the screen's colour (gold asleep, red when something broke,
 * teal once picks are saved, cyan while it runs to load). Only one emblem is on
 * screen at a time. The mascot is sized by the medallion (styles/12-arena-more.css),
 * not by its `size` prop.
 */
export const StatusEmblem = ({ kind }: { kind: EmblemKind }) => (
  <div className={`status-emblem ${kind}`} aria-hidden="true">
    <Mascot mood={EMBLEM_MOOD[kind]} />
  </div>
);
