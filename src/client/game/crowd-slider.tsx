import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { Battle, Side } from '../../shared/game';
import { BULLSEYE_MISS, CALL_POINTS, CROWD_POINTS } from '../../shared/game';
import { detent, detentCenter } from '../haptics';
import { playDetent } from '../sound';
import { DETENT_CENTER, DETENT_STEP, bullseyeBand, detentBetween } from './detents';
import type { TutorialStep } from './tutorial';

type CrowdSliderProps = {
  battle: Battle;
  value: number | null;
  onChange: (value: number) => void;
  /** Until a winner is picked the slider is shown but can't be moved. */
  locked: boolean;
  /** What this battle's points are multiplied by: 2 for the Showdown. */
  weight?: number;
  tutorialStep?: TutorialStep | null;
  onSkipTutorial?: () => void;
};

const readout = (battle: Battle, value: number | null): string => {
  if (value === null) {
    return 'Drag to guess the split';
  }
  if (value === 50) {
    return 'A dead heat';
  }
  return value > 50
    ? `${value}% back ${battle.a}`
    : `${100 - value}% back ${battle.b}`;
};

/** What a battle is worth, said once before the first pick so the reveal holds no surprise. */
const stakesFor = (weight: number): string =>
  `Call: ${CALL_POINTS * weight} · Crowd read: up to ${CROWD_POINTS * weight} · within ${BULLSEYE_MISS} is a Bullseye`;

/** A notch under the track at every DETENT_STEP, except the centre, which has its own mark. */
const NOTCHES = Array.from(
  { length: 100 / DETENT_STEP - 1 },
  (_, i) => (i + 1) * DETENT_STEP
).filter((at) => at !== DETENT_CENTER);

export const CrowdSlider = ({
  battle,
  value,
  onChange,
  locked,
  weight = 1,
  tutorialStep = null,
  onSkipTutorial,
}: CrowdSliderProps) => {
  const ref = useRef<HTMLInputElement>(null);
  // Where the thumb was at the last change, to tell which notches a drag passed.
  const previous = useRef(value ?? DETENT_CENTER);
  // The track colour follows the thumb through a CSS variable.
  useEffect(() => {
    ref.current?.style.setProperty('--p', String((value ?? 50) / 100));
  }, [value]);
  const change = (next: number) => {
    const notch = detentBetween(previous.current, next);
    previous.current = next;
    if (notch === 'center') {
      detentCenter();
      playDetent(true);
    } else if (notch === 'step') {
      detent();
      playDetent(false);
    }
    onChange(next);
  };
  // The side the guess leans to gets the louder number.
  const lead: Side | null =
    value === null || value === 50 ? null : value > 50 ? 'A' : 'B';
  const band = value === null ? null : bullseyeBand(value, BULLSEYE_MISS);
  let instruction = 'Pick a side, then guess the crowd split.';
  if (tutorialStep === 'winner') {
    instruction = 'Quick guide 1/2: Tap the community you think wins.';
  } else if (tutorialStep === 'crowd') {
    instruction = `Quick guide 2/2: Guess what percentage of players will back ${battle.a}, then lock in.`;
  }
  const sliderClass = [
    'slider-block',
    locked ? 'locked' : '',
    tutorialStep === 'crowd' ? 'tutorial-crowd' : '',
  ].filter(Boolean).join(' ');
  return (
    <div className={sliderClass}>
      <div className="slider-instruction">
        <p className="slider-label" aria-live="polite">
          {instruction}
        </p>
        {tutorialStep && onSkipTutorial ? (
          <button
            className="tutorial-skip"
            type="button"
            aria-label="Skip tutorial"
            onClick={onSkipTutorial}
          >
            Skip
          </button>
        ) : null}
      </div>
      <div className="range-wrap">
        {/* The Bullseye zone: a bracket under the thumb. If the crowd lands inside it, the read is a Bullseye. */}
        {band ? (
          <span
            className="bullseye-band"
            aria-hidden="true"
            style={{ '--lo': band.low / 100, '--hi': band.high / 100 } as CSSProperties}
          />
        ) : null}
        {NOTCHES.map((at) => (
          <span
            key={at}
            className="notch"
            aria-hidden="true"
            style={{ '--at': at / 100 } as CSSProperties}
          />
        ))}
        <input
          ref={ref}
          className={value === null ? 'range untouched' : 'range'}
          type="range"
          min={0}
          max={100}
          step={1}
          value={value ?? 50}
          disabled={locked}
          aria-label={`Percent of players backing ${battle.a}`}
          aria-valuetext={readout(battle, value)}
          onChange={(e) => change(Number(e.target.value))}
          // Touch and click on the thumb without dragging still counts as placing it.
          onPointerUp={(e) => change(Number(e.currentTarget.value))}
        />
      </div>
      <div className="poles" aria-hidden="true">
        <span className="pole pole-a">
          <span className={lead === 'A' ? 'pole-pct lead' : 'pole-pct'}>
            {value !== null ? `${value}%` : '–'}
          </span>
          <span className="pole-name" title={battle.a}>
            {battle.a}
          </span>
        </span>
        <span className="pole pole-b">
          <span className={lead === 'B' ? 'pole-pct lead' : 'pole-pct'}>
            {value !== null ? `${100 - value}%` : '–'}
          </span>
          <span className="pole-name" title={battle.b}>
            {battle.b}
          </span>
        </span>
      </div>
      <p className="stakes">{stakesFor(weight)}</p>
      {/* The same zone in numbers, so "within 5" is something the player can aim at. */}
      <p className="stakes zone">
        {band
          ? `Bullseye if the crowd lands ${band.low}–${band.high}% for ${battle.a}`
          : ' '}
      </p>
    </div>
  );
};
