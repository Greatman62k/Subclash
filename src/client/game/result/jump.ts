import { prefersReducedMotion } from '../../motion';

/** The fold that holds the per-battle recap. */
export const NUMBERS_FOLD_ID = 'numbers-fold';

/** The id of one battle's recap card. */
export const battleCardId = (index: number): string => `battle-${index}`;

/** How long the jumped-to card keeps its highlight. */
const HIGHLIGHT_MS = 1400;

const showBattle = (index: number): void => {
  const card = document.getElementById(battleCardId(index));
  if (!card) {
    return;
  }
  card.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'start',
  });
  card.focus({ preventScroll: true });
  card.classList.add('jumped');
  window.setTimeout(() => card.classList.remove('jumped'), HIGHLIGHT_MS);
};

/**
 * Takes the player from a medal on the score card to that battle's recap: opens
 * the recap fold if it is shut, scrolls the card into view and marks it for a
 * moment. A card that is not on the page is simply left alone.
 *
 * A shut fold has not rendered its cards yet (see `Fold`), so after opening it
 * this waits for the fold's `toggle` event and a frame for the cards to appear.
 */
export const jumpToBattle = (index: number): void => {
  const fold = document.getElementById(NUMBERS_FOLD_ID);
  if (fold instanceof HTMLDetailsElement && !fold.open) {
    fold.addEventListener(
      'toggle',
      () => window.requestAnimationFrame(() => showBattle(index)),
      { once: true },
    );
    fold.open = true;
    return;
  }
  showBattle(index);
};
