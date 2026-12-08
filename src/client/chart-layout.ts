// Layout helpers for the two SVG charts. The charts are drawn at the width the
// page gives them (see use-chart-width.ts), so a 12 px label is 12 px on the
// screen at any phone width. These pure helpers decide what fits.

/** Text size of every chart label, in screen pixels. */
export const CHART_FONT = 12;

/** Drawn width used before the page has been measured, and when it cannot be. */
export const DEFAULT_CHART_W = 320;
export const MIN_CHART_W = 200;
export const MAX_CHART_W = 640;

/** Space kept between two labels that share a line. */
const GAP = 12;

/** How wide `text` draws, in px, in the chart font (bold for names). */
export type Measure = (text: string, bold: boolean) => number;

/** Used until the real font can be measured: a little generous, so text never overruns. */
export const estimateMeasure: Measure = (text, bold) =>
  text.length * (bold ? 7.2 : 6.5);

/** The real width from a canvas, in the font the page uses. Null where there is no canvas. */
export const canvasMeasure = (fontFamily: string): Measure | null => {
  if (typeof document === 'undefined') {
    return null;
  }
  const context = document.createElement('canvas').getContext('2d');
  if (!context) {
    return null;
  }
  return (text, bold) => {
    context.font = `${bold ? 700 : 400} ${CHART_FONT}px ${fontFamily}`;
    // A little over, for rounding and for fonts that swap in late.
    return context.measureText(text).width * 1.03 + 1;
  };
};

/** The width to draw at: whole pixels, kept inside a sane range. */
export const clampChartWidth = (width: number): number =>
  Number.isFinite(width) && width > 0
    ? Math.round(Math.min(MAX_CHART_W, Math.max(MIN_CHART_W, width)))
    : DEFAULT_CHART_W;

/** A community name cut to fit `px` wide, ending in an ellipsis when it had to be cut. */
export const fitName = (
  name: string,
  px: number,
  measure: Measure = estimateMeasure
): string => {
  if (measure(name, true) <= px) {
    return name;
  }
  for (let n = name.length - 1; n > 0; n -= 1) {
    const cut = `${name.slice(0, n).trimEnd()}…`;
    if (measure(cut, true) <= px) {
      return cut;
    }
  }
  return '…';
};

/** Two names that share a line, one at each end: each keeps what it needs, and only a too-long one is cut. */
export const fitPair = (
  a: string,
  b: string,
  px: number,
  measure: Measure = estimateMeasure
): [string, string] => {
  const room = px - GAP;
  const wa = measure(a, true);
  const wb = measure(b, true);
  if (wa + wb <= room) {
    return [a, b];
  }
  if (wa <= room / 2) {
    return [a, fitName(b, room - wa, measure)];
  }
  if (wb <= room / 2) {
    return [fitName(a, room - wb, measure), b];
  }
  return [fitName(a, room / 2, measure), fitName(b, room / 2, measure)];
};

/** True when "a v b" fits on one line of `px`. */
export const namesFitOneLine = (
  a: string,
  b: string,
  px: number,
  measure: Measure = estimateMeasure
): boolean => measure(a, true) + measure(` v ${b}`, false) <= px;

/**
 * A note as one line when it fits in `px`; else the first part on its own line
 * and the rest together; else one part per line.
 */
export const noteLines = (
  parts: string[],
  px: number,
  measure: Measure = estimateMeasure
): string[] => {
  const fits = (text: string): boolean => measure(text, false) <= px;
  const joined = parts.join(' · ');
  if (fits(joined)) {
    return [joined];
  }
  const [first, ...rest] = parts;
  const tail = rest.join(' · ');
  return first !== undefined && rest.length > 1 && fits(first) && fits(tail)
    ? [first, tail]
    : parts;
};
