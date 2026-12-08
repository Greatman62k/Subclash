import type { CSSProperties } from 'react';

/**
 * The runner shown on the loading screens: the mascot as a book, drawn side-on
 * and running to the right. It is a separate drawing from the square mascot
 * (ui/mascot.tsx hands the `run` mood over to it) because a run needs long
 * limbs and a body that leans, which the little square cannot do. Its cover
 * and its face are the square mascot's: the teal and red camps split by the
 * gold bolt, and the `happy` face (it runs gladly, so no sweat drop).
 *
 * Everything is drawn in the pixel space of the reference artwork it was traced
 * from (1080 wide), so the numbers below can be compared with it directly. The
 * pose lives in the stylesheet (styles/16-mascot.css): each limb segment is a
 * group that turns around its joint, drawn hanging straight down, and the
 * static pose and the stride are just angles for those groups. The limbs are
 * white, and one outline filter draws the dark edge around each limb as a
 * whole, so the joints show no seams.
 */

const INK = '#14192a';
const GLOVE = '#f06457';

/** The square mascot's colours (ui/mascot.tsx), so the two read as one character. */
const TEAL = '#63e6be';
const RED = '#ff6b64';
const GOLD = '#f5c542';
/** The spine: the teal one step darker, so the book still has an edge. */
const SPINE = '#38b895';

/**
 * The cover is the square mascot's tile redrawn on the book's 334 x 430 cover:
 * the same teal and red camps on a gold ground, split by the same gold bolt
 * (the gap between the two paths), inside a 12 px gold frame. The paths are the
 * tile's own points (its 2..30 box) stretched to the cover's inner box, with
 * circular corners; the cover's coordinates are the book's own, centred on 0.
 */
const COVER_TEAL = 'M-122 -203H42.2L-24.2 -29H31.1L-46.4 203H-122A24 24 0 0 1 -146 179V-179A24 24 0 0 1 -122 -203Z';
const COVER_RED = 'M86.5 -203H140A24 24 0 0 1 164 -179V179A24 24 0 0 1 140 203H-2.1L75.4 -29H20.1Z';

const LIMB = {
  fill: 'none',
  stroke: '#fff',
  strokeWidth: 40,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

const THIGH = 165;
const SHIN = 150;
const FOOT_X = 80;
const FOOT_Y = 28;

/** Where each limb is attached: hips on the book's bottom edge, shoulders at its sides. */
const HIP = { a: [485, 690], b: [548, 672] } as const;
const SHOULDER = { l: [472, 455], r: [785, 574] } as const;
const ARM = { l: { upper: 208, fore: 80 }, r: { upper: 103, fore: 95 } } as const;

/** Speed lines: where each starts and ends, and its height. Thin at the tail, round at the head. */
const SPEED: readonly (readonly [number, number, number])[] = [
  [220, 425, 287],
  [45, 405, 337],
  [210, 390, 388],
  [0, 355, 502],
  [235, 335, 578],
  [95, 320, 625],
];

type LegSide = 'a' | 'b';
type ArmSide = 'l' | 'r';

/** One leg: a thigh, then a shin that ends in a foot pointing forwards. */
const Leg = ({ side }: { side: LegSide }) => (
  <g filter="url(#rb-outline)">
    <g transform={`translate(${HIP[side][0]} ${HIP[side][1]})`}>
      <g className={`rb-thigh ${side}`}>
        <line x1="0" y1="0" x2="0" y2={THIGH} {...LIMB} />
        <g transform={`translate(0 ${THIGH})`}>
          <g className={`rb-shin ${side}`}>
            <line x1="0" y1="0" x2="0" y2={SHIN} {...LIMB} />
            <line x1="0" y1={SHIN} x2={FOOT_X} y2={SHIN + FOOT_Y} {...LIMB} strokeWidth={42} />
          </g>
        </g>
      </g>
    </g>
  </g>
);

/** One arm: an upper arm, then a forearm that ends in a boxing glove. */
const Arm = ({ side }: { side: ArmSide }) => (
  <g filter="url(#rb-outline)">
    <g transform={`translate(${SHOULDER[side][0]} ${SHOULDER[side][1]})`}>
      <g className={`rb-up ${side}`}>
        <line x1="0" y1="0" x2="0" y2={ARM[side].upper} {...LIMB} />
        <g transform={`translate(0 ${ARM[side].upper})`}>
          <g className={`rb-fore ${side}`}>
            <line x1="0" y1="0" x2="0" y2={ARM[side].fore} {...LIMB} />
            <circle cx="0" cy={ARM[side].fore} r="54" fill={GLOVE} stroke="#1a1d2b" strokeWidth="3.5" />
          </g>
        </g>
      </g>
    </g>
  </g>
);

const FACE_LINE = {
  fill: 'none',
  stroke: INK,
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/**
 * The square mascot's `happy` face (ui/mascot.tsx): smiling arcs for eyes, raised
 * brows and an open grin with a tongue, one eye on each camp. It is drawn in that
 * tile's own units and scaled up by the factor that maps the tile to the cover
 * (310 / 28), so the strokes keep the weight they have on the square mascot.
 */
const Face = () => (
  <g transform="translate(-168.1 -212.4) scale(11.0714)">
    <g transform="translate(8.2 13.4)">
      <path d="M-3.6 1.6Q0-3.4 3.6 1.6" {...FACE_LINE} />
    </g>
    <g transform="translate(23.8 13.4)">
      <path d="M-3.6 1.6Q0-3.4 3.6 1.6" {...FACE_LINE} />
    </g>
    <path d="M5 7Q8 5.4 11 7" {...FACE_LINE} strokeWidth={1.3} />
    <path d="M21 7Q24 5.4 27 7" {...FACE_LINE} strokeWidth={1.3} />
    <path d="M11 21.4Q16 29.4 21 21.4Z" fill={INK} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
    <path d="M13.8 24.5Q16 22.7 18.2 24.5Q16 25.5 13.8 24.5Z" fill="#ff8a80" />
  </g>
);

type RunnerProps = {
  /** Width in CSS pixels; the drawing is wider than tall and sits in a square of this size. */
  size?: number;
  /** Seconds to wait before the entrance. */
  delay?: number;
  className?: string | undefined;
};

export const Runner = ({ size = 64, delay = 0, className }: RunnerProps) => (
  <svg
    className={`mascot mood-run${className ? ` ${className}` : ''}`}
    viewBox="-10 150 1100 880"
    style={{ '--ms': `${size}px`, '--md': `${delay}s` } as CSSProperties}
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <filter
        id="rb-outline"
        filterUnits="userSpaceOnUse"
        x="-200"
        y="-100"
        width="1500"
        height="1400"
        colorInterpolationFilters="sRGB"
      >
        <feMorphology in="SourceAlpha" operator="dilate" radius="3.5" result="grown" />
        <feFlood floodColor={INK} />
        <feComposite in2="grown" operator="in" result="edge" />
        <feMerge>
          <feMergeNode in="edge" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <clipPath id="rb-cover">
        <rect x="-158" y="-215" width="334" height="430" rx="14" />
      </clipPath>
    </defs>
    <g className="m-pop">
      <ellipse className="rb-shadow" cx="550" cy="925" rx="345" ry="21" fill="#000" />
      {SPEED.map(([x0, x1, y], i) => (
        <path
          key={y}
          className="rb-speed"
          style={{ '--i': i } as CSSProperties}
          d={`M${x0} ${y}L${x1} ${y - 7}A7 7 0 0 1 ${x1} ${y + 7}Z`}
          fill="#6d7a94"
        />
      ))}
      <g className="rb-body">
        <Leg side="a" />
        {/* The book: leaning right, its spine on the left, the square mascot's tile on the cover. */}
        <g transform="translate(610 493) rotate(16)">
          <rect x="-196" y="-222" width="52" height="444" rx="10" fill={SPINE} stroke={INK} strokeWidth="4" />
          <g clipPath="url(#rb-cover)">
            <rect x="-158" y="-215" width="334" height="430" fill={GOLD} />
            <path d={COVER_TEAL} fill={TEAL} />
            <path d={COVER_RED} fill={RED} />
            <rect x="-124" y="-180" width="89" height="20" rx="10" fill="#fff" opacity="0.3" />
            <rect x="97.6" y="-180" width="39" height="20" rx="10" fill="#fff" opacity="0.3" />
          </g>
          <rect x="-158" y="-215" width="334" height="430" rx="14" fill="none" stroke={INK} strokeWidth="4" />
          <Face />
        </g>
        <Leg side="b" />
        <Arm side="l" />
        <Arm side="r" />
      </g>
    </g>
  </svg>
);
