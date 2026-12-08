import { useEffect, useRef, useState } from 'react';

/**
 * Whether an element is on screen right now. Decorative motion keys off this,
 * so nothing animates (or keeps a layer alive) while it is scrolled away. A
 * webview with no IntersectionObserver never reports in view, so it gets the
 * still version, never an always-on animation.
 */
export const useInView = <T extends Element>(threshold = 0.3) => {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setInView(entries.some((entry) => entry.isIntersecting)),
      { threshold }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [threshold]);
  return [ref, inView] as const;
};
