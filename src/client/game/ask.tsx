import { useEffect, useState, type ReactNode } from 'react';
import type { Battle, GameState, Pick, Side } from '../../shared/game';
import { BATTLES_PER_DAY, battleWeight, dayForEdition, questionOf } from '../../shared/game';
import { thud, tick } from '../haptics';
import { playShowdown, playSound, playThud, unlockAudio } from '../sound';
import { badgeHintLine, lockLabel } from '../format';
import { Chase, Fighter, Steps } from '../ui';
import { CrowdSlider } from './crowd-slider';
import {
  markTutorialDone,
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
};

export const Ask = ({ state, index, busy, onLock }: AskProps) => {
  const [side, setSide] = useState<Side | null>(null);
  const [guessA, setGuessA] = useState<number | null>(null);
  const [tutorialStep, setTutorialStep] = useState<TutorialStep | null>(() =>
    index === 0 && shouldShowTutorial() ? 'winner' : null
  );
  // How many times each side has been picked this battle. Each pick bumps it,
  // which replays that fighter's lunge and sparks; the arena's count (the sum)
  // replays the flash on the VS medallion.
  const [hits, setHits] = useState<Record<Side, number>>({ A: 0, B: 0 });
  // The Showdown announces itself once, as its battle comes up.
  const showdown = battleWeight(dayForEdition(state.dayNumber), index) > 1;
  useEffect(() => {
    if (showdown) playShowdown();
  }, [showdown, index]);
  const battle = state.battles[index];
  if (!battle) {
    return null;
  }
  const badgeHint = badgeHintLine(state.streak);
  const last = index === BATTLES_PER_DAY - 1;
  const weight = battleWeight(dayForEdition(state.dayNumber), index);
  const ready = side !== null && guessA !== null;
  const pick = (next: Side) => {
    unlockAudio();
    setSide(next);
    if (tutorialStep === 'winner') setTutorialStep('crowd');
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
  const skipTutorial = () => {
    markTutorialDone();
    setTutorialStep(null);
  };

  return (
    <section className="screen ask">
      <Steps total={BATTLES_PER_DAY} index={index} />
      <Chase />
      {index === 0 && badgeHint ? <p className="badge-hint">{badgeHint}</p> : null}
      <p className="kicker">
        Battle {index + 1} of {BATTLES_PER_DAY}
        {originOf(battle, state.yourPitch === index)}
      </p>
      {weight > 1 ? (
        <p className="showdown-tag">Showdown · worth {weight === 2 ? 'double' : `${weight}x`}</p>
      ) : null}
      <h1 className="question">{questionOf(battle)}</h1>
      {battle.lore ? <p className="lore">{battle.lore}</p> : null}
      <div className={arenaClass}>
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
        onChange={setGuessA}
        locked={side === null}
        weight={weight}
        tutorialStep={tutorialStep}
        onSkipTutorial={skipTutorial}
      />
      <button
        className="btn"
        disabled={!ready || busy}
        onClick={() => {
          if (side !== null && guessA !== null) {
            if (tutorialStep) markTutorialDone();
            tick();
            playSound(last ? 'confirm' : 'lock');
            onLock({ side, guessA });
          }
        }}
      >
        {busy
          ? 'Fetching numbers...'
          : lockLabel(side === 'A' ? battle.a : battle.b, side, guessA)}
      </button>
      {last ? <p className="lock-note">Last battle: the numbers reveal next.</p> : null}
    </section>
  );
};
