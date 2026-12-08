import type { CSSProperties, ReactNode } from 'react';
import type { MascotMood } from './mascot-mood';
import { Runner } from './runner';

// The mascot: the wordmark's tile (teal and red camps split by a gold bolt)
// with a face, two arms ending in boxing gloves and two legs. It is built from
// shapes in code, so there is nothing to load, and eyes, brows, mouth and arm
// poses swap with the mood. Each arm is two jointed segments (m-up, m-fore) and
// each leg two (m-thigh, m-shin); styles/16-mascot.css bends them at the joints.
// The arms sit inside the head group, so they tip with it; the legs sit in the
// body, behind the head. The `run` mood is not this drawing but a book, side-on,
// with long limbs (ui/runner.tsx). Motion is off for reduced motion; the pose and the
// expression itself still show. It is decorative: the verdict text beside it
// says the same thing, so screen readers skip it.
//
// Drawn flat on purpose (no gradients by id), so it renders on any screen
// without ArenaDefs being mounted.

const INK = '#10131e';
const TEAL = '#63e6be';
const RED = '#ff6b64';
const GOLD = '#f5c542';
const GOLD_DEEP = '#7a5208';
/** The pale stroke the limbs are drawn in. */
const LIMB = '#eef2fd';

type Side = 'l' | 'r';

const EYE_X: Record<Side, number> = { l: 8.2, r: 23.8 };
const EYE_Y = 13.4;
/** The skin colour behind each eye, which a heavy eyelid is painted in. */
const SKIN: Record<Side, string> = { l: TEAL, r: RED };

/** A five-point star around (0,0), as an SVG points list. */
const starPoints = (outer: number, inner: number): string =>
  Array.from({ length: 10 }, (_, i) => {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 === 0 ? outer : inner;
    return `${(Math.cos(angle) * radius).toFixed(2)},${(Math.sin(angle) * radius).toFixed(2)}`;
  }).join(' ');

const STAR = starPoints(2.9, 1.25);

const line = {
  fill: 'none',
  stroke: INK,
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/** Every mood the square mascot draws; `run` is a separate drawing (ui/runner.tsx). */
type StillMood = Exclude<MascotMood, 'run'>;

type RoundMood = Extract<MascotMood, 'idle' | 'think' | 'smirk' | 'sad'>;

/** Where the pupil sits in an ordinary round eye: x, y and radius. */
const PUPIL: Record<RoundMood, [number, number, number]> = {
  idle: [0, 0.4, 1.9],
  think: [0, -1.4, 1.9],
  smirk: [1, 0.3, 1.9],
  sad: [0, 1.3, 1.6],
};

const Eye = ({ side, mood }: { side: Side; mood: StillMood }) => {
  let art: ReactNode;
  let blinks = false;
  switch (mood) {
    case 'happy':
      art = <path d="M-3.6 1.6Q0-3.4 3.6 1.6" {...line} />;
      break;
    case 'sleep':
      art = <path d="M-3.4-0.4Q0 2.8 3.4-0.4" {...line} />;
      break;
    case 'oops':
      art = <path d="M-2.6-2.6L2.6 2.6M2.6-2.6L-2.6 2.6" {...line} />;
      break;
    case 'hype':
      art = (
        <>
          <ellipse rx="3.9" ry="4.3" fill="#fff" stroke={INK} strokeWidth="0.7" />
          <polygon
            className="m-star"
            points={STAR}
            fill={GOLD}
            stroke={GOLD_DEEP}
            strokeWidth="0.5"
            strokeLinejoin="round"
          />
        </>
      );
      break;
    default: {
      const [px, py, pr] = PUPIL[mood];
      blinks = true;
      art = (
        <>
          <ellipse rx="3.5" ry="4" fill="#fff" stroke={INK} strokeWidth="0.7" />
          <g transform={`translate(${px} ${py})`}>
            <g className={mood === 'think' ? 'm-pupil m-scan' : 'm-pupil'}>
              <circle r={pr} fill={INK} />
              <circle cx="0.7" cy="-0.7" r="0.55" fill="#fff" />
            </g>
          </g>
          {mood === 'smirk' ? (
            <>
              <path d="M-4.2-4.8H4.2V-0.5H-4.2Z" fill={SKIN[side]} />
              <path d="M-3.7-0.5H3.7" stroke={INK} strokeWidth="1.1" strokeLinecap="round" />
            </>
          ) : null}
        </>
      );
    }
  }
  return (
    <g transform={`translate(${EYE_X[side]} ${EYE_Y})`}>
      <g className={blinks ? 'm-eye blink' : 'm-eye'}>{art}</g>
    </g>
  );
};

/** Left and right brow paths per mood; none while asleep. */
const BROWS: Record<StillMood, [string, string] | null> = {
  idle: ['M5 8.4Q8 7 11 8.4', 'M21 8.4Q24 7 27 8.4'],
  think: ['M5 6.4Q8 4.8 11 6.2', 'M21 9L27 8'],
  happy: ['M5 7Q8 5.4 11 7', 'M21 7Q24 5.4 27 7'],
  hype: ['M4.8 5.4Q8 3.6 11.2 5.6', 'M20.8 5.6Q24 3.6 27.2 5.4'],
  smirk: ['M5 7.6L11 7.2', 'M21 6.8Q24 5.2 27 6.6'],
  sad: ['M5 9.6L11 7', 'M21 7L27 9.6'],
  oops: ['M5 8.6L11 7.2', 'M21 7.2L27 8.6'],
  sleep: null,
};

const MOUTH: Record<StillMood, ReactNode> = {
  idle: <path d="M12.2 23Q16 25.8 19.8 23" {...line} />,
  think: <path d="M13 24.6L19.4 23.4" {...line} />,
  happy: (
    <>
      <path d="M11 21.4Q16 29.4 21 21.4Z" fill={INK} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
      <path d="M13.8 24.5Q16 22.7 18.2 24.5Q16 25.5 13.8 24.5Z" fill="#ff8a80" />
    </>
  ),
  hype: (
    <>
      <path d="M9.6 20.6Q16 32 22.4 20.6Z" fill={INK} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
      <path d="M10.6 21.1Q16 21.9 21.4 21.1Q20.8 23.3 16 23.3Q11.2 23.3 10.6 21.1Z" fill="#fff" />
      <path d="M13 25.2Q16 22.9 19 25.2Q16 26.2 13 25.2Z" fill="#ff8a80" />
    </>
  ),
  smirk: <path d="M12 24.2Q16.5 25.2 21 21.8" {...line} />,
  sad: <path d="M12.2 25.6Q16 22 19.8 25.6" {...line} />,
  oops: <path d="M11 23.6q1.25-2.2 2.5 0t2.5 0t2.5 0t2.5 0" {...line} />,
  sleep: <ellipse className="m-breathe" cx="16" cy="24" rx="1.7" ry="2.1" fill={INK} />,
};

const limb = {
  stroke: LIMB,
  strokeWidth: 1.9,
  strokeLinecap: 'round',
} as const;

/** Shoulder and hip joints, in the head's and the body's own coordinates. */
const SHOULDER_X: Record<Side, number> = { l: 1, r: 31 };
const SHOULDER_Y = 20;
const HIP_X: Record<Side, number> = { l: 11, r: 21 };
const HIP_Y = 28;

const THIGH = 5.6;
const SHIN = 5.4;
const FOOT = 3;
const UPPER_ARM = 6;
const FOREARM = 5.6;

/**
 * One arm: an upper arm, then a forearm that ends in the glove. Both segments
 * hang straight down; the CSS poses rotate each one around its joint (the
 * shoulder, then the elbow).
 */
const Arm = ({ side }: { side: Side }) => {
  const left = side === 'l';
  return (
    <g transform={`translate(${SHOULDER_X[side]} ${SHOULDER_Y})`}>
      <g className={`m-arm ${side}`}>
        <g className="m-up">
          <line x1="0" y1="0" x2="0" y2={UPPER_ARM} {...limb} />
          <g transform={`translate(0 ${UPPER_ARM})`}>
            <g className="m-fore">
              <line x1="0" y1="0" x2="0" y2={FOREARM} {...limb} />
              <circle
                cx="0"
                cy="6.4"
                r="3.2"
                fill={left ? '#1f5d54' : '#6b2326'}
                stroke={left ? TEAL : RED}
                strokeWidth="1.3"
              />
              <circle cx="-0.9" cy="5.5" r="1" fill="#fff" opacity="0.35" />
            </g>
          </g>
        </g>
      </g>
    </g>
  );
};

/** One leg: a thigh, then a shin with a foot that points outwards. */
const Leg = ({ side }: { side: Side }) => (
  <g transform={`translate(${HIP_X[side]} ${HIP_Y})`}>
    <g className={`m-leg ${side}`}>
      <g className="m-thigh">
        <line x1="0" y1="0" x2="0" y2={THIGH} {...limb} />
        <g transform={`translate(0 ${THIGH})`}>
          <g className="m-shin">
            <line x1="0" y1="0" x2="0" y2={SHIN} {...limb} />
            <line x1="0" y1={SHIN} x2={side === 'l' ? -FOOT : FOOT} y2={SHIN} {...limb} />
          </g>
        </g>
      </g>
    </g>
  </g>
);

const Sparkle = ({ x, y, delay }: { x: number; y: number; delay: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path
      className="m-sparkle"
      style={{ animationDelay: `${delay}s` }}
      d="M0-2.4L0.7-0.7L2.4 0L0.7 0.7L0 2.4L-0.7 0.7L-2.4 0L-0.7-0.7Z"
      fill={GOLD}
    />
  </g>
);

/** Per-mood extras drawn around the head: sparkles, sweat, sleep, speed lines. */
const Extras = ({ mood }: { mood: StillMood }) => {
  switch (mood) {
    case 'hype':
      return (
        <>
          <Sparkle x={-3} y={0} delay={0} />
          <Sparkle x={35} y={-1} delay={0.3} />
          <Sparkle x={31} y={-7} delay={0.6} />
        </>
      );
    case 'sad':
      return (
        <g transform="translate(31.4 8)">
          <path
            className="m-drop"
            d="M0-2.6C1.6-0.4 2.3 0.6 2.3 1.5A2.3 2.3 0 0 1-2.3 1.5C-2.3 0.6-1.6-0.4 0-2.6Z"
            fill="#9fdcff"
            stroke="#2a6c93"
            strokeWidth="0.5"
          />
        </g>
      );
    case 'sleep':
      return (
        <>
          <text className="m-z" x="29" y="3" fontSize="6" fontWeight="800" fill="#cfe3f2">
            z
          </text>
          <text className="m-z two" x="33" y="-3" fontSize="4.4" fontWeight="800" fill="#cfe3f2">
            z
          </text>
        </>
      );
    default:
      return null;
  }
};

const Crown = () => (
  <g className="m-crown">
    <path
      d="M9.5 2L8.2-5.2L12.6-1.2L16-7.2L19.4-1.2L23.8-5.2L22.5 2Z"
      fill={GOLD}
      stroke={GOLD_DEEP}
      strokeWidth="0.7"
      strokeLinejoin="round"
    />
    <circle cx="16" cy="-0.6" r="0.95" fill={RED} />
  </g>
);

type MascotProps = {
  mood: MascotMood;
  /** Width and height in CSS pixels. */
  size?: number;
  /** A gold crown on its head, for a day in gold. */
  crowned?: boolean;
  /** Seconds to wait before the entrance, so it can land with another effect. */
  delay?: number;
  className?: string;
};

/** The mascot, reacting with `mood`. Changing `mood` replays its entrance. */
export const Mascot = ({ mood, size = 64, crowned = false, delay = 0, className }: MascotProps) => {
  if (mood === 'run') {
    return <Runner size={size} delay={delay} className={className} />;
  }
  const brows = BROWS[mood];
  return (
    <svg
      className={`mascot mood-${mood}${className ? ` ${className}` : ''}`}
      viewBox="-11 -11 54 54"
      style={{ '--ms': `${size}px`, '--md': `${delay}s` } as CSSProperties}
      aria-hidden="true"
      focusable="false"
    >
      <ellipse className="m-shadow" cx="16" cy="40.6" rx="11" ry="1.5" fill="#000" opacity="0.4" />
      <g key={mood} className="m-pop">
        <g className="m-body">
          <Leg side="l" />
          <Leg side="r" />
          <g className="m-head">
            <rect x="1" y="1" width="30" height="30" rx="7" fill={GOLD} stroke="#161b22" strokeWidth="1.4" />
            <path d="M8 2h11l-6 12h5l-7 16H8a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6z" fill={TEAL} />
            <path d="M23 2h1a6 6 0 0 1 6 6v16a6 6 0 0 1-6 6h-9l7-16h-5z" fill={RED} />
            <rect x="4" y="3.6" width="8" height="1.8" rx="0.9" fill="#fff" opacity="0.3" />
            <rect x="24" y="3.6" width="3.5" height="1.8" rx="0.9" fill="#fff" opacity="0.3" />
            <Eye side="l" mood={mood} />
            <Eye side="r" mood={mood} />
            {brows ? (
              <>
                <path d={brows[0]} {...line} strokeWidth={1.3} />
                <path d={brows[1]} {...line} strokeWidth={1.3} />
              </>
            ) : null}
            {MOUTH[mood]}
            <Arm side="l" />
            <Arm side="r" />
          </g>
          {crowned ? <Crown /> : null}
          <Extras mood={mood} />
        </g>
      </g>
    </svg>
  );
};
