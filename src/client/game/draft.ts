import type { Pick } from '../../shared/game';
import { BATTLES_PER_DAY } from '../../shared/game';

// The player's answers are kept on this device until the server accepts them,
// so a reload or a failed request never loses a half-finished play.

const draftKeyFor = (postId: string): string => `subclash:draft:${postId}`;

export const readDraft = (postId: string): Pick[] => {
  try {
    const raw = window.localStorage.getItem(draftKeyFor(postId));
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value) || value.length > BATTLES_PER_DAY) return [];
    return value.filter((item): item is Pick => {
      if (typeof item !== 'object' || item === null) return false;
      const pick = item as Record<string, unknown>;
      return (pick['side'] === 'A' || pick['side'] === 'B') &&
        typeof pick['guessA'] === 'number' && Number.isFinite(pick['guessA']);
    }).slice(0, BATTLES_PER_DAY);
  } catch {
    return [];
  }
};

export const writeDraft = (postId: string, picks: Pick[]): void => {
  try { window.localStorage.setItem(draftKeyFor(postId), JSON.stringify(picks)); }
  catch { /* Private browsing or storage restrictions must not block play. */ }
};

export const clearDraft = (postId: string): void => {
  try { window.localStorage.removeItem(draftKeyFor(postId)); }
  catch { /* Storage may be unavailable. */ }
};
