import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { prefersReducedMotion } from '../motion';
import { TUTORIAL_STEP_COUNT, tutorialStepNumber, tutorialText, type TutorialStep } from './tutorial';

/** Space between the highlighted element and the bubble's arrow tip. */
const GAP = 10;
/** Clear space kept under the bubble when it has to scroll into view. */
const MARGIN = 4;

type CoachProps = {
  step: TutorialStep;
  /** The positioned screen the bubble floats over. Offsets are measured from it. */
  screen: RefObject<HTMLElement | null>;
  /** What this step points at: the arena, the slider or the Lock button. */
  anchor: RefObject<HTMLElement | null>;
  practice?: boolean;
  /** Skips the guide; in practice it closes the practice run. */
  onSkip: () => void;
};

/** Writes the bubble's position: just under `target`, with the arrow at its centre. Does nothing until all three exist. */
const placeBubble = (el: HTMLElement | null, host: HTMLElement | null, target: HTMLElement | null): void => {
  if (!el || !host || !target) return;
  const h = host.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  el.style.top = `${Math.round(t.bottom - h.top + GAP)}px`;
  el.style.setProperty('--arrow', `${Math.round(t.left + t.width / 2 - h.left)}px`);
  el.dataset.placed = 'true';
};

/**
 * One step of the guide as a small bubble with an arrow, under the element it
 * points at. It floats over the screen (absolute, measured), so it takes no
 * room: the text can change length between steps and nothing under it moves.
 * It only covers things that are idle at that step: the locked slider on step 1,
 * the disabled Lock button on step 2, and the empty space under Lock on step 3.
 *
 * It is placed by writing its position straight to the element, not through
 * state: it is a measurement of the page, not something the page renders from.
 * It stays hidden (see `.coach` in 20-hints.css) until the first placement.
 */
export const Coach = ({ step, screen, anchor, practice = false, onSkip }: CoachProps) => {
  const bubble = useRef<HTMLDivElement>(null);

  // Between steps the screen is already mounted, so place the bubble before it
  // is painted: the new text never shows for a frame at the old step's spot.
  useLayoutEffect(() => {
    placeBubble(bubble.current, screen.current, anchor.current);
  }, [step, screen, anchor]);

  // On the first mount the screen's own ref is attached after this component's
  // layout effects run, so the first placement waits for a normal effect. The
  // same effect keeps the bubble in place if the layout changes size, and on a
  // short screen brings it into view, only as far as it needs.
  useEffect(() => {
    const place = () => placeBubble(bubble.current, screen.current, anchor.current);
    place();
    const el = bubble.current;
    if (el) {
      const hidden = el.getBoundingClientRect().bottom + MARGIN - window.innerHeight;
      if (hidden > 0) window.scrollBy({ top: hidden, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (screen.current) observer?.observe(screen.current);
    if (anchor.current) observer?.observe(anchor.current);
    window.addEventListener('resize', place);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [step, screen, anchor]);

  return (
    <div ref={bubble} className="coach" role="status" aria-live="polite">
      <div className="coach-body">
        <p className="coach-step">
          {practice ? 'Practice · ' : ''}
          {tutorialStepNumber(step)} of {TUTORIAL_STEP_COUNT}
        </p>
        <p className="coach-text">{tutorialText(step, practice)}</p>
      </div>
      <button
        className="tutorial-skip"
        type="button"
        aria-label={practice ? 'Close practice' : 'Skip tutorial'}
        onClick={onSkip}
      >
        {practice ? 'Done' : 'Skip'}
      </button>
    </div>
  );
};
