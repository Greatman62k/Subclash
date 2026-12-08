import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../motion';

/** The bar waits for the score ring's count-up (700 ms) to finish before it moves. */
const FIRST_DELAY_MS = 900;

/** A short fill for a few XP, a longer one for a big day, never slower than this. */
const fillMs = (distance: number): number =>
  Math.min(2200, 650 + Math.abs(distance) * 3);

/**
 * The XP number on screen. It waits for the score, then eases from `from` to
 * `to`, and if `to` moves later (fresh crowd numbers) it eases from where it
 * is to the new target with no wait. Under reduced motion it is just `to`.
 */
export const useXpFill = (from: number, to: number): number => {
  const reduced = prefersReducedMotion();
  const [shown, setShown] = useState(reduced ? to : from);
  const current = useRef(shown);
  // True once a fill has finished, so only the first one waits for the score.
  const settled = useRef(false);

  useEffect(() => {
    if (reduced) {
      return;
    }
    const start = current.current;
    const ms = fillMs(to - start);
    const delay = settled.current ? 0 : FIRST_DELAY_MS;
    let frame = 0;
    const tick = (now: number, began: number) => {
      const t = Math.min(1, (now - began) / ms);
      const next = Math.round(start + (to - start) * (1 - Math.pow(1 - t, 3)));
      current.current = next;
      setShown(next);
      if (t < 1) {
        frame = requestAnimationFrame((later) => tick(later, began));
      } else {
        settled.current = true;
      }
    };
    const go = window.setTimeout(() => {
      const began = performance.now();
      frame = requestAnimationFrame((now) => tick(now, began));
    }, delay);
    // A webview that pauses animation frames must still end on the real number.
    const done = window.setTimeout(
      () => {
        current.current = to;
        setShown(to);
        settled.current = true;
      },
      delay + ms + 150
    );
    return () => {
      window.clearTimeout(go);
      window.clearTimeout(done);
      cancelAnimationFrame(frame);
    };
  }, [to, reduced]);

  return reduced ? to : shown;
};
