import { useEffect, useRef, useState } from 'react';

/** True when the player has asked their device for less motion. */
export const prefersReducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/**
 * Counts from 0 up to `target` over `ms`, easing out, and from the number on
 * screen to a new target if it changes later. Under reduced motion it is just
 * the target, so nobody waits on a number.
 */
export const useCountUp = (target: number, ms: number): number => {
  const reduced = prefersReducedMotion();
  const [value, setValue] = useState(reduced ? target : 0);
  const current = useRef(value);
  useEffect(() => {
    current.current = value;
  }, [value]);
  useEffect(() => {
    if (reduced) {
      return;
    }
    let frame = 0;
    const start = performance.now();
    const from = current.current;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const next = Math.round(from + (target - from) * (1 - Math.pow(1 - t, 3)));
      current.current = next;
      setValue(next);
      if (t < 1) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    // A webview that pauses animation frames must still end on the real number.
    const done = window.setTimeout(() => {
      current.current = target;
      setValue(target);
    }, ms + 150);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(done);
    };
  }, [target, ms, reduced]);
  return reduced ? target : value;
};
