import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BattleResult, GameState } from '../shared/game';
import {
  BATTLES_PER_DAY,
  BULLSEYE_MISS,
  EARLY_READ_PLAYERS,
  POINTS_PER_BATTLE,
  questionOf,
  nameOf,
  nearMissFor,
  readMiss,
  verdictFor,
} from '../shared/game';
import { buzzFor } from './haptics';
import { prefersReducedMotion, useCountUp } from './motion';
import { playSound, playTap, stopSound } from './sound';
import { useCountTicks } from './use-count-ticks';
import { ArenaBolt, ArenaDefs, Split, StatDuel, Steps } from './ui';
import { Confetti, CrownBurst, Flash, FloatPoints } from './ui/celebrate';
import { Mascot } from './ui/mascot';
import { moodForVerdict } from './ui/mascot-mood';
import { tierOf } from './ui/tier';
import { markScoringTaught, scoringLine, shouldTeachScoring } from './game/tutorial';

// The payoff, one beat at a time. After the last pick locks: a short "counting
// the votes" pause, then each battle's numbers, the crowd and a verdict. The
// last battle leads to the alignment chart. Returning players skip the reveal
// and see results directly.

/** How long a battle's bars and crowd split take to settle before the verdict. */
const SETTLE_MS = 2300;
const INTRO_MS = 1100;
/** How long the points take to count up, and the pause before a great verdict's number starts (it fades in over 0.3 s first). */
const COUNT_MS = 500;
const GREAT_COUNT_DELAY_MS = 300;
/** The beat of stillness before a Bullseye lands. Other verdicts arrive straight away. */
const HITSTOP_MS = 140;
/** Clear space kept between the verdict and the edge of the screen when it scrolls into view. */
const VERDICT_MARGIN = 16;

type VerdictChipProps = { result: BattleResult };

/** The one-line verdict on a battle, with how far off the read was. */
export const VerdictChip = ({ result }: VerdictChipProps) => {
  const verdict = verdictFor(result);
  return (
    <p className={`verdict-chip ${verdict.tone}`}>
      <span className="verdict-label">{verdict.label}</span>
      <span className="verdict-miss">
        off by {readMiss(result)} pts vs scoring target
      </span>
      <span className="verdict-miss">
        Target: {Math.round(result.scoreCrowdA)}% for {result.a} (your vote excluded)
      </span>
    </p>
  );
};

const Intro = ({ onNext }: { onNext: () => void }) => {
  useEffect(() => {
    if (prefersReducedMotion()) {
      return;
    }
    playSound('revealIntro');
    return () => stopSound('revealIntro');
  }, []);

  useEffect(() => {
    // Always through a timer that cleanup can cancel: calling onNext directly
    // ran twice under StrictMode and skipped the first battle.
    const timer = setTimeout(onNext, prefersReducedMotion() ? 0 : INTRO_MS);
    return () => clearTimeout(timer);
  }, [onNext]);
  return (
    <section className="screen reveal reveal-intro" aria-live="polite">
      <ArenaDefs />
      <Mascot mood="think" size={92} />
      <div className="reveal-clash" aria-hidden="true">
        <ArenaBolt />
        <div className="reveal-vs">VS</div>
      </div>
      <p className="kicker">Counting the votes</p>
    </section>
  );
};

type BeatProps = {
  result: BattleResult;
  index: number;
  /** Points from the battles revealed before this one, so the total can grow beat by beat. */
  before: number;
  /** What the whole day could pay, which the running total is out of. */
  maxTotal: number;
  /** Said once, on a new player's first verdict: what the call and the crowd read are worth. */
  teachScoring: boolean;
  onNext: () => void;
};

const Beat = ({ result, index, before, maxTotal, teachScoring, onNext }: BeatProps) => {
  const [reduced] = useState(prefersReducedMotion);
  const [settled, setSettled] = useState(reduced);
  const [held, setHeld] = useState(false);
  const verdict = verdictFor(result);
  const nearMiss = nearMissFor(result);
  // The number starts counting once it can be seen: a great verdict fades its
  // points in after the slam, and counting behind that would waste the ticks.
  const countDelay = verdict.tone === 'great' ? GREAT_COUNT_DELAY_MS : 0;
  const [counting, setCounting] = useState(reduced);
  const points = useCountUp(counting ? result.points : 0, COUNT_MS);
  useCountTicks(points, result.points, counting && !reduced);
  const last = index === BATTLES_PER_DAY - 1;

  // How much show the verdict gets. A Bullseye is the full treatment: a held
  // breath, the slam, a shake and a flash. Any gold score (80+) adds confetti
  // and a crown. A miss gets none of it. Reduced motion gets none of it either.
  const bullseye = verdict.label === 'Bullseye';
  const gold = tierOf(result.points, result.max) === 'hi';
  const hitStop = !reduced && bullseye ? HITSTOP_MS : 0;
  const holding = held && !settled;
  const verdictRef = useRef<HTMLDivElement>(null);

  // Every beat opens at the top: the last one may have left the page scrolled down.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // On a short screen the verdict lands below the fold. Bring it up before it
  // is first painted, so the slam, shake and crown play where they can be seen.
  // Instant, not smooth: a scroll must not fight the shake. It moves only as far
  // as the bottom needs, and never so far that the top of the verdict leaves.
  useLayoutEffect(() => {
    const el = verdictRef.current;
    if (!settled || !el) {
      return;
    }
    const { top, bottom } = el.getBoundingClientRect();
    const hidden = bottom + VERDICT_MARGIN - window.innerHeight;
    if (hidden > 0) {
      window.scrollBy(0, Math.max(0, Math.min(hidden, top - VERDICT_MARGIN)));
    }
  }, [settled]);

  useEffect(() => {
    if (settled) {
      return;
    }
    // The hold starts when the numbers have settled and ends with the verdict.
    // A tap on Skip settles at once, and cleanup cancels both timers.
    const timers: number[] = [];
    if (hitStop > 0) {
      timers.push(window.setTimeout(() => setHeld(true), SETTLE_MS));
    }
    timers.push(window.setTimeout(() => setSettled(true), SETTLE_MS + hitStop));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [settled, hitStop]);

  // Once the line is on screen it has been taught, here and on every later visit.
  useEffect(() => {
    if (settled && teachScoring) markScoringTaught();
  }, [settled, teachScoring]);

  useEffect(() => {
    if (!settled || counting) {
      return;
    }
    const timer = window.setTimeout(() => setCounting(true), countDelay);
    return () => window.clearTimeout(timer);
  }, [settled, counting, countDelay]);

  // The bars start to fill; a skip or the end of the wait cuts the sound off.
  useEffect(() => {
    if (settled) {
      return;
    }
    playSound('beatStart');
    return () => stopSound('beatStart');
  }, [settled]);

  // The verdict lands with its own sting, which a tap on Next cuts short.
  useEffect(() => {
    if (!settled) {
      return;
    }
    buzzFor(verdict.tone);
    playSound(verdict.tone);
    return () => stopSound(verdict.tone);
  }, [settled, verdict.tone]);

  const fx = settled && !reduced;
  const shaking = fx && bullseye;
  const verdictClass = [
    'reveal-verdict',
    verdict.tone,
    bullseye ? 'bullseye' : '',
    fx && gold ? 'crowned' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <section
        className={`screen reveal${holding ? ' holding' : ''}${shaking ? ' shake' : ''}`}
      >
        <Steps total={BATTLES_PER_DAY} index={index} showCount={false} />
        <p className="kicker">
          Battle {index + 1} of {BATTLES_PER_DAY}
        </p>
        <h1 className="question">{questionOf(result)}</h1>
        <p className="sub">You backed {nameOf(result, result.pick)}.</p>
        <StatDuel result={result} />
        <Split result={result} />
        {settled ? (
          <div ref={verdictRef} className={verdictClass} aria-live="polite">
            {fx && gold ? <CrownBurst /> : null}
            {/* It reacts as the verdict lands: on the slam for a great read. */}
            <Mascot
              className="verdict-mascot"
              mood={moodForVerdict(verdict)}
              size={64}
              delay={reduced ? 0 : verdict.tone === 'great' ? 0.25 : 0.1}
            />
            <VerdictChip result={result} />
            {result.players >= EARLY_READ_PLAYERS && readMiss(result) <= BULLSEYE_MISS ? (
              <p className="close-read-pop">Crowd read nailed.</p>
            ) : null}
            {nearMiss ? (
              <p className={`near-miss-pop ${nearMiss.kind}`}>{nearMiss.text}</p>
            ) : null}
            <p className="reveal-points">
              {fx && result.points > 0 ? (
                <FloatPoints
                  points={result.points}
                  tone={verdict.tone}
                  delayMs={countDelay + COUNT_MS}
                />
              ) : null}
              +{points}
              <span className="reveal-points-detail">
                {result.callPoints} for the call · {result.crowdPoints} for the
                crowd
              </span>
            </p>
            {teachScoring ? (
              <p className="scoring-hint">
                {scoringLine(Math.max(1, Math.round(result.max / POINTS_PER_BATTLE)))}
              </p>
            ) : null}
            <p className="reveal-running">
              {last ? 'Final total' : 'Running total'}{' '}
              <strong>{before + points}</strong> / {maxTotal}
            </p>
            <button
              className="btn"
              onClick={() => {
                if (last) {
                  playSound('confirm');
                } else {
                  playTap();
                }
                onNext();
              }}
            >
              {last ? 'Place on the alignment chart' : 'Next battle'}
            </button>
          </div>
        ) : (
          <>
            <div className="reveal-watch" aria-hidden="true">
              <Mascot mood="think" size={64} />
            </div>
            <button
              className="btn ghost"
              onClick={() => {
                playTap();
                setSettled(true);
              }}
            >
              Skip
            </button>
          </>
        )}
      </section>
      {/* Outside the section: it shakes, and a transformed parent would carry
          these fixed layers along with it. */}
      {fx && gold ? <Confetti /> : null}
      {shaking ? <Flash /> : null}
    </>
  );
};

type RevealProps = { state: GameState; onDone: () => void };

/** The intro and battle beats; the final beat hands off to the alignment chart. */
export const Reveal = ({ state, onDone }: RevealProps) => {
  const [step, setStep] = useState(0);
  const next = useCallback(() => setStep((s) => s + 1), []);
  // Decided once, as the reveal opens: the line belongs to the first verdict only.
  const [teachScoring] = useState(shouldTeachScoring);
  const mine = state.mine;
  if (!mine) {
    return null;
  }
  if (step === 0) {
    return <Intro onNext={next} />;
  }
  const result = mine.battles[step - 1];
  if (result) {
    const last = step === BATTLES_PER_DAY;
    const before = mine.battles
      .slice(0, step - 1)
      .reduce((sum, battle) => sum + battle.points, 0);
    return (
      <Beat
        key={step}
        result={result}
        index={step - 1}
        before={before}
        maxTotal={mine.maxTotal}
        teachScoring={teachScoring && step === 1}
        onNext={last ? onDone : next}
      />
    );
  }
  return null;
};
