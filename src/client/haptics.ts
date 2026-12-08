import { prefersReducedMotion } from './motion';

/**
 * A short vibration where the device offers one. Android browsers do; iOS
 * webviews don't, and there the call quietly does nothing. Never throws, and
 * stays silent for anyone who asked for reduced motion.
 */
export const buzz = (pattern: number | number[]): void => {
  if (prefersReducedMotion()) {
    return;
  }
  try {
    const vibrate: unknown = Reflect.get(navigator, 'vibrate');
    if (typeof vibrate === 'function') {
      Reflect.apply(vibrate, navigator, [pattern]);
    }
  } catch {
    // no haptics here, which is fine
  }
};

/** A short, soft knock when a fighter is picked. */
export const thud = (): void => buzz(8);

/** A light tick when a pick is locked in. */
export const tick = (): void => buzz(12);

/** A faint tick as the crowd slider passes a notch (every 10). */
export const detent = (): void => buzz(4);

/** A firmer tick at the slider's dead centre. */
export const detentCenter = (): void => buzz(10);

/** One pulse by verdict: a flourish for a great call, a nudge for a good one, nothing for a miss. */
export const buzzFor = (tone: 'great' | 'good' | 'miss'): void => {
  if (tone === 'great') {
    buzz([30, 50, 30]);
  } else if (tone === 'good') {
    buzz(20);
  }
};

