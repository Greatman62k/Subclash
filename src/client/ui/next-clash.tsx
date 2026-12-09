import { useEffect, useState } from 'react';
import { nextClashAt, nextClashLine } from '../../shared/game';
import { useInView } from '../use-in-view';

/**
 * "Next clash in 5h 12m 3s." on the splash of a played post. It ticks once a
 * second, but only while it is on screen and the page is visible, so a feed of
 * splash posts does not re-render itself off screen. The moment it counts to
 * is fixed when the card opens: at zero it says the next clash is live and
 * stops, instead of starting a new 24-hour countdown under a card that still
 * shows yesterday's result.
 */
export const NextClash = () => {
  const [ref, inView] = useInView<HTMLSpanElement>(0.1);
  const [target] = useState(() => nextClashAt(new Date()).getTime());
  const [now, setNow] = useState(() => Date.now());
  // A webview with no IntersectionObserver can't say what is on screen. A
  // countdown frozen at its first number is worse than one that ticks, so
  // there it simply follows page visibility.
  const live = inView || typeof IntersectionObserver === 'undefined';
  const left = target - now;
  const done = left <= 0;

  useEffect(() => {
    if (!live || done) return;
    let timer: number | null = null;
    const start = () => {
      if (timer !== null || document.visibilityState !== 'visible') return;
      timer = window.setInterval(() => setNow(Date.now()), 1000);
    };
    const stop = () => {
      if (timer === null) return;
      window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        stop();
        return;
      }
      setNow(Date.now());
      start();
    };
    // Catch up at once on coming into view, so the number is never a stale one.
    const catchUp = window.setTimeout(() => setNow(Date.now()), 0);
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearTimeout(catchUp);
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [live, done]);

  return <span ref={ref}>{nextClashLine(left)}</span>;
};
