import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Battle, GameState, Pick, Side } from '../../shared/game';
import { BATTLES_PER_DAY, battleWeight, dayForEdition, questionOf } from '../../shared/game';
import { thud, tick } from '../haptics';
import { playShowdown, playSound, playThud, unlockAudio } from '../sound';
import { badgeHintLine, lockLabel } from '../format';
import { Chase, Fighter, Steps } from '../ui';
import { reportTutorial } from '../journey';
import { Coach } from './coach';
import { CrowdSlider } from './crowd-slider';
import {
  armScoringLine,
  markTutorialDone,
  nextTutorialStep,
  shouldShowTutorial,
  type TutorialStep,
} from './tutorial';

/** Where a battle came from, for the line above the question. */
const originOf = (battle: Battle, yours: boolean): ReactNode => {
  if (yours) {
    return ' · your pitch';
  }
  if (battle.kind === 'trending') {
    return ' · face-off of the day';
  }
  // The name sits in its own span so the kicker's uppercase style leaves it as typed.
  return battle.author ? (
    <>
      {' · pitched by '}
      <span className="username">u/{battle.author}</span>
    </>
  ) : (
    ''
  );
};

type AskProps = {
  state: GameState;
  index: number;
  busy: boolean;
  onLock: (pick: Pick) => void;
  /**
   * "How to play": the same screen and the same guide, on the first battle of
   * the day, with nothing saved. Locking in or tapping Done calls `onExit`.
   */
  practice?: { onExit: () => void };
};

export const Ask = ({ state, index, busy, onLock, practice }: AskProps) => {
  const [side, setSide] = useState<Side | null>(null);
  const [guessA, setGuessA] = useState<number | null>(null);
  const [tutorialStep, setTutorialStep] = useState<TutorialStep | null>(() =>
    practice || (index === 0 && shouldShowTutorial(state)) ? 'winner' : null
  );
  // What the guide points at, one element per step.
  const screenRef = useRef<HTMLElement>(null);
  const arenaRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const lockRef = useRef<HTMLButtonElement>(null);
  const anchors = { winner: arenaRef, crowd: sliderRef, lock: lockRef };
  // Journeys and the scoring line care about a real play, never about practice.
  const guided = tutorialStep !== null && !practice;
  const [guideShown] = useState(guided);
  useEffect(() => {
    if (guideShown) reportTutorial('shown');
  }, [guideShown]);
  // A player the server does not know gets the scoring rule once, at their first verdict.
  useEffect(() => {
    if (!practice) armScoringLine(state);
  }, [practice, state]);
  // How many times each side has been picked this battle. Each pick bumps it,
  // which replays that fighter's lunge and sparks; the arena's count (the sum)
  // replays the flash on the VS medallion.
  const [hits, setHits] = useState<Record<Side, number>>({ A: 0, B: 0 });
  // The Showdown announces itself once, as its battle comes up.
  const showdown = !practice && battleWeight(dayForEdition(state.dayNumber), index) > 1;
  useEffect(() => {
    if (showdown) playShowdown();
  }, [showdown, index]);
  const battle = state.battles[index];
  if (!battle) {
    return null;
  }
  const badgeHint = badgeHintLine(state.streak);
  const last = index === BATTLES_PER_DAY - 1;
  const weight = practice ? 1 : battleWeight(dayForEdition(state.dayNumber), index);
  const ready = side !== null && guessA !== null;
  const pick = (next: Side) => {
    unlockAudio();
    setSide(next);
    setTutorialStep((step) => nextTutorialStep(step, 'picked'));
    setHits((h) => ({ ...h, [next]: h[next] + 1 }));
    thud();
    playThud();
  };
  const arenaHits = hits.A + hits.B;
  const arenaClass = [
    'arena',
    arenaHits > 0 ? (arenaHits % 2 === 1 ? 'hit-odd' : 'hit-even') : '',
    tutorialStep === 'winner' ? 'tutorial-winner' : '',
  ].filter(Boolean).join(' ');
  const guess = (value: number) => {
    setGuessA(value);
    setTutorialStep((step) => nextTutorialStep(step, 'guessed'));
  };
  const skipTutorial = () => {
    if (practice) {
      practice.onExit();
      return;
    }
    markTutorialDone();
    reportTutorial('skipped');
    setTutorialStep(null);
  };

  return (
    <section ref={screenRef} className={tutorialStep ? 'screen ask coaching' : 'screen ask'}>
      {practice ? null : <Steps total={BATTLES_PER_DAY} index={index} />}
      {practice ? null : <Chase />}
      {!practice && index === 0 && badgeHint ? <p className="badge-hint">{badgeHint}</p> : null}
      <p className="kicker">
        {practice ? (
          'How to play · practice, nothing is saved'
        ) : (
          <>
            Battle {index + 1} of {BATTLES_PER_DAY}
            {originOf(battle, state.yourPitch === index)}
          </>
        )}
      </p>
      {weight > 1 ? (
        <p className="showdown-tag">Showdown · worth {weight === 2 ? 'double' : `${weight}x`}</p>
      ) : null}
      <h1 className="question">{questionOf(battle)}</h1>
      {battle.lore ? <p className="lore">{battle.lore}</p> : null}
      <div ref={arenaRef} className={arenaClass}>
        <Fighter
          name={battle.a}
          icon={battle.iconA}
          side="A"
          selected={side === 'A'}
          dimmed={side === 'B'}
          hit={hits.A}
          onPick={() => pick('A')}
        />
        <span className="vs" aria-hidden="true">
          VS
        </span>
        <Fighter
          name={battle.b}
          icon={battle.iconB}
          side="B"
          selected={side === 'B'}
          dimmed={side === 'A'}
          hit={hits.B}
          onPick={() => pick('B')}
        />
      </div>
      <CrowdSlider
        battle={battle}
        value={guessA}
        onChange={guess}
        locked={side === null}
        tutorialStep={tutorialStep}
        blockRef={sliderRef}
      />
      <button
        ref={lockRef}
        className={tutorialStep === 'lock' ? 'btn tutorial-lock' : 'btn'}
        disabled={!ready || busy}
        onClick={() => {
          if (side !== null && guessA !== null) {
            tick();
            if (practice) {
              playSound('confirm');
              practice.onExit();
              return;
            }
            if (tutorialStep) {
              markTutorialDone();
              reportTutorial('completed');
            }
            playSound(last ? 'confirm' : 'lock');
            onLock({ side, guessA });
          }
        }}
      >
        {busy
          ? 'Fetching numbers...'
          : lockLabel(side === 'A' ? battle.a : battle.b, side, guessA)}
      </button>
      {last && !practice ? <p className="lock-note">Last battle: the numbers reveal next.</p> : null}
      {tutorialStep ? (
        <Coach
          step={tutorialStep}
          screen={screenRef}
          anchor={anchors[tutorialStep]}
          practice={Boolean(practice)}
          onSkip={skipTutorial}
        />
      ) : null}
    </section>
  );
};
