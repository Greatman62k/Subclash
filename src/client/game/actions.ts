import { exitExpandedMode, showToast } from '@devvit/web/client';
import { playNope, playSound } from '../sound';

export const closeView = (e: { nativeEvent: MouseEvent }) => {
  try {
    exitExpandedMode(e.nativeEvent);
  } catch {
    // already inline, nothing to close
  }
};

export const copy = async (text: string, message: string) => {
  try {
    await navigator.clipboard.writeText(text);
    playSound('confirm');
    showToast(message);
  } catch {
    playNope();
    showToast('Could not copy that.');
  }
};
