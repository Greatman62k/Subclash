import { settings } from '@devvit/web/server';
import { parseBannedList } from '../../shared/game';
import type { BannedList } from '../../shared/game';

/** The moderators' extra banned words: an app setting, so no upload is needed to change it. */
export const BANNED_WORDS_SETTING = 'bannedWords';
/** The moderators' allow-list: words that are never refused as banned. */
export const ALLOWED_WORDS_SETTING = 'allowedWords';

const readSetting = async (name: string): Promise<string | undefined> => {
  try {
    return await settings.get<string>(name);
  } catch (error) {
    console.error(`${name} setting unreadable`, error);
    return undefined;
  }
};

/**
 * The moderators' word lists, read fresh from the app settings: the extra
 * banned words and the allow-list. Never throws. A setting that cannot be read
 * counts as empty, so an unreadable ban list leaves the built-in list in force
 * (the pitch goes on; a moderator approves it before it can fight, and the next
 * build reads the setting again) and an unreadable allow-list allows nothing.
 */
export const loadBannedWords = async (): Promise<BannedList> => {
  const [banned, allowed] = await Promise.all([
    readSetting(BANNED_WORDS_SETTING),
    readSetting(ALLOWED_WORDS_SETTING),
  ]);
  return parseBannedList(banned, allowed);
};

/** The allow-list on its own, for the pitch form: the browser has no other way to know it. */
export const loadAllowedWords = async (): Promise<string[]> => [...(await loadBannedWords()).allowed];
