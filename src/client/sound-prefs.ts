// The player's mute choice, kept on this device. Pure, so it is unit tested.

export const MUTE_KEY = 'subclash:muted';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Sound is on until the player turns it off. Storage that is missing or refuses to answer means "on". */
export const readMuted = (store: Store | null): boolean => {
  try {
    return store?.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
};

export const writeMuted = (store: Store | null, muted: boolean): void => {
  try {
    store?.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Private browsing or storage restrictions must not block play.
  }
};
