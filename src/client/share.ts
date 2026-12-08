import * as devvit from '@devvit/web/client';

export type ShareOutcome = 'shared' | 'copied' | 'failed';

/**
 * Opens Reddit's share sheet with the result line. Where the sheet isn't there
 * or refuses, the line and the post link are copied instead. The sheet is
 * looked up at runtime so a client without it still builds and falls back.
 */
export const shareResult = async (
  title: string,
  text: string,
  url: string
): Promise<ShareOutcome> => {
  const sheet: unknown = Reflect.get(devvit, 'showShareSheet');
  if (typeof sheet === 'function') {
    try {
      await Reflect.apply(sheet, undefined, [{ title, text: url ? `${text}\n${url}` : text }]);
      return 'shared';
    } catch (error) {
      console.error('share sheet failed', error);
    }
  }
  try {
    await navigator.clipboard.writeText(url ? `${text}\n${url}` : text);
    return 'copied';
  } catch {
    return 'failed';
  }
};
