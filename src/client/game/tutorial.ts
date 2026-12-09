import type { GameState } from '../../shared/game';
import { BULLSEYE_MISS, CALL_POINTS, CROWD_POINTS } from '../../shared/game';

const TUTORIAL_KEY = 'subclash:tutorial:v1';
const SCORING_KEY = 'subclash:scoring-line:v1';

/** The guide's three steps, in order: tap a side, move the slider, lock in. */
export type TutorialStep = 'winner' | 'crowd' | 'lock';

export const TUTORIAL_STEP_COUNT = 3;

/** What the player just did, as far as the guide cares. */
export type TutorialAction = 'picked' | 'guessed' | 'locked';

/**
 * Where the guide goes after an action. It only ever moves forward: changing
 * the pick on step 2, or moving the slider again on step 3, leaves it where it
 * is. Step 2 is done when the slider has a value, which a drag or a tap on the
 * track both set. Locking in ends it.
 */
export const nextTutorialStep = (step: TutorialStep | null, action: TutorialAction): TutorialStep | null => {
  if (step === null) return null;
  if (action === 'locked') return null;
  if (step === 'winner' && action === 'picked') return 'crowd';
  if (step === 'crowd' && action === 'guessed') return 'lock';
  return step;
};

/** 1, 2 or 3, for "1 of 3". */
export const tutorialStepNumber = (step: TutorialStep): number =>
  step === 'winner' ? 1 : step === 'crowd' ? 2 : 3;

/**
 * What a battle is worth, in one line. `weight` is 2 for a Showdown. It is said
 * once, at the player's first verdict, and again in the practice run.
 */
export const scoringLine = (weight = 1): string =>
  `Your call is worth ${CALL_POINTS * weight}. Your crowd read is worth up to ${CROWD_POINTS * weight}, and within ${BULLSEYE_MISS} of the crowd is a Bullseye.`;

/** The words in the bubble for a step. Practice adds the scoring, since it has no reveal to teach it. */
export const tutorialText = (step: TutorialStep, practice = false): string => {
  switch (step) {
    case 'winner':
      return 'Tap the community you think will win.';
    case 'crowd':
      return 'Now drag the slider to guess how the crowd splits.';
    case 'lock':
      return practice
        ? `Nice guess. Lock it in. ${scoringLine()}`
        : 'Nice guess. Now lock it in.';
  }
};

/** The part of the game state that says whether the server already knows this player. */
export type KnownPlayerState = Pick<GameState, 'bests' | 'streak' | 'xp'>;

/**
 * True for a player the server has seen play before: a best day or streak on
 * record, a streak running, or XP banked. They know the game, so the guide
 * never shows for them, whatever this device has stored. That covers a new
 * phone or browser, cleared storage, and a webview that blocks storage.
 */
export const isKnownPlayer = (state: KnownPlayerState): boolean =>
  state.bests.day > 0 ||
  state.bests.streak > 0 ||
  state.streak.count > 0 ||
  (state.xp?.banked ?? 0) > 0;

/** The pieces of `window.localStorage` the guide uses. */
export type TutorialStore = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * The guide's "seen it" memory, and the one-time scoring line's. Storage is
 * the long-term copy; the flags in memory cover the rest of this page load
 * when storage throws, so a skipped or finished guide stays gone instead of
 * coming back on the next battle.
 *
 * The scoring line belongs to the player's first verdict. It is armed when a
 * player the server does not know starts answering, and taught once, so it
 * cannot show to someone who has already read it, on this device or this load.
 */
export const createTutorial = (getStore: () => TutorialStore) => {
  let doneThisLoad = false;
  let scoringArmed = false;
  let scoringTaughtThisLoad = false;
  const stored = (key: string): boolean => {
    try {
      return getStore().getItem(key) === 'done';
    } catch {
      return false;
    }
  };
  const store = (key: string): void => {
    try {
      getStore().setItem(key, 'done');
    } catch {
      // Storage restrictions must not block play.
    }
  };
  return {
    shouldShow: (state: KnownPlayerState): boolean => {
      if (doneThisLoad || isKnownPlayer(state)) return false;
      return !stored(TUTORIAL_KEY);
    },
    markDone: (): void => {
      doneThisLoad = true;
      store(TUTORIAL_KEY);
    },
    /** Called when a battle is on screen. Only a player the server does not know gets the line. */
    armScoring: (state: KnownPlayerState): void => {
      if (scoringTaughtThisLoad || isKnownPlayer(state) || stored(SCORING_KEY)) return;
      scoringArmed = true;
    },
    shouldTeachScoring: (): boolean => scoringArmed && !scoringTaughtThisLoad,
    markScoringTaught: (): void => {
      scoringTaughtThisLoad = true;
      scoringArmed = false;
      store(SCORING_KEY);
    },
  };
};

const tutorial = createTutorial(() => window.localStorage);

export const shouldShowTutorial = tutorial.shouldShow;
export const markTutorialDone = tutorial.markDone;
export const armScoringLine = tutorial.armScoring;
export const shouldTeachScoring = tutorial.shouldTeachScoring;
export const markScoringTaught = tutorial.markScoringTaught;
