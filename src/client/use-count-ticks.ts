import { useEffect, useRef } from 'react';
import { tickIndex } from './count-ticks';
import { playTick } from './sound';

/**
 * Plays a rising tick as the number on screen (`value`, from `useCountUp`)
 * climbs toward `target`. At most one tick per render, and only for the first
 * climb: once the number has landed, a later change of target (fresh crowd
 * numbers arriving) moves the number silently. Does nothing while `enabled` is
 * false, so reduced motion, and a result the player is only reopening, stay
 * quiet.
 */
export const useCountTicks = (value: number, target: number, enabled: boolean): void => {
  const last = useRef(0);
  const landed = useRef(false);
  useEffect(() => {
    if (!enabled || landed.current || target <= 0) {
      return;
    }
    const index = tickIndex(value, target);
    if (index > last.current) {
      last.current = index;
      playTick(index);
    }
    if (value >= target) {
      landed.current = true;
    }
  }, [value, target, enabled]);
};
