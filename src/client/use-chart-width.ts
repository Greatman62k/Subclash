import { useLayoutEffect, useRef, useState } from 'react';
import {
  DEFAULT_CHART_W,
  canvasMeasure,
  clampChartWidth,
  estimateMeasure,
  type Measure,
} from './chart-layout';

/**
 * The width an SVG chart is shown at, and a way to measure its text. Drawing
 * the chart at this width (not a fixed 320 that the browser then scales) keeps
 * its labels the size the CSS says. Uses the observed layout width, which an
 * ancestor's pop-in transform does not change.
 */
export const useChartWidth = () => {
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(DEFAULT_CHART_W);
  const [measure, setMeasure] = useState<Measure>(() => estimateMeasure);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const family = getComputedStyle(element).fontFamily;
    const applyRealMeasure = () => {
      const real = canvasMeasure(family);
      if (real) {
        setMeasure(() => real);
      }
    };
    applyRealMeasure();
    // Measured again once the page's fonts have loaded.
    void document.fonts?.ready.then(applyRealMeasure);
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const next = entries[entries.length - 1]?.contentRect.width;
      if (next !== undefined) {
        setWidth(clampChartWidth(next));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width, measure] as const;
};
