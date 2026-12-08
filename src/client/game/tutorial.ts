const TUTORIAL_KEY = 'subclash:tutorial:v1';

export type TutorialStep = 'winner' | 'crowd';

export const shouldShowTutorial = (): boolean => {
  try {
    return window.localStorage.getItem(TUTORIAL_KEY) !== 'done';
  } catch {
    return true;
  }
};

export const markTutorialDone = (): void => {
  try {
    window.localStorage.setItem(TUTORIAL_KEY, 'done');
  } catch {
    // Storage restrictions must not block play.
  }
};
