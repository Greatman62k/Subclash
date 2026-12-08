import { useEffect, useRef } from 'react';
import { ArenaDefs, Crown } from './arena';

// One-shot celebration pieces for the reveal. Everything is drawn in code
// (a small canvas, CSS and the existing SVG crown), so there is nothing to
// load. The caller mounts them only when motion is allowed.

const COLORS = ['#ffd35c', '#f4bd50', '#63e6be', '#ff6b64', '#ffffff'];
const PIECES = 56;
const LIFE_MS = 1900;

/**
 * A burst of confetti thrown up from behind the verdict, falling under
 * gravity and fading out. It sits above the screen and never takes a tap.
 */
export const Confetti = () => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) {
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    const pieces = Array.from({ length: PIECES }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15;
      const speed = 6 + Math.random() * 9;
      return {
        x: w / 2,
        y: h * 0.45,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 5 + Math.random() * 5,
        turn: Math.random() * 6,
        spin: (Math.random() - 0.5) * 0.35,
        color: COLORS[i % COLORS.length] ?? '#ffd35c',
      };
    });

    let frame = 0;
    let last = performance.now();
    const start = last;
    const tick = (now: number) => {
      const step = Math.min(2, (now - last) / 16.7);
      last = now;
      const age = now - start;
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = Math.max(0, Math.min(1, (LIFE_MS - age) / 500));
      for (const p of pieces) {
        p.vy += 0.34 * step;
        p.vx *= 0.992;
        p.x += p.vx * step;
        p.y += p.vy * step;
        p.turn += p.spin * step;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.turn);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
        ctx.restore();
      }
      if (age < LIFE_MS) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);

    // A webview that pauses animation frames must not leave confetti frozen on screen.
    const clear = window.setTimeout(() => ctx.clearRect(0, 0, w, h), LIFE_MS + 200);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(clear);
    };
  }, []);

  return <canvas ref={ref} className="fx-confetti" aria-hidden="true" />;
};

/** One quick gold flash over the whole screen, timed to the slam. */
export const Flash = () => <div className="fx-flash" aria-hidden="true" />;

const SPARKS = 8;

/** A crown that pops in above the verdict with a ring of sparks. */
export const CrownBurst = () => (
  <div className="fx-crown" aria-hidden="true">
    {/* The crown's gold gradients live in ArenaDefs, which the beats don't mount. */}
    <ArenaDefs />
    <Crown className="fx-crown-art" />
    {Array.from({ length: SPARKS }, (_, i) => (
      <span key={i} className="fx-spark" style={{ ['--a' as string]: `${(360 / SPARKS) * i}deg` }} />
    ))}
  </div>
);

/**
 * The points as a number that pops off the score and drifts up, once, as the
 * count lands (`delayMs` after the verdict). It is a copy of the score: the real
 * number stays where it is. It never takes a tap, and the caller mounts it only
 * when motion is allowed.
 */
export const FloatPoints = ({
  points,
  tone,
  delayMs,
}: {
  points: number;
  tone: 'great' | 'good' | 'miss';
  delayMs: number;
}) => (
  <span className={`fx-plus ${tone}`} style={{ animationDelay: `${delayMs}ms` }} aria-hidden="true">
    +{points}
  </span>
);
