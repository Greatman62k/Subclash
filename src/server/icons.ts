// Pure helper for community icon URLs. No Devvit imports, so it is unit tested.

/**
 * Hosts Reddit serves community icons from. Anything else is dropped, so a
 * stray value from the API can never make the game load an arbitrary image.
 */
const ICON_HOSTS = new Set([
  'styles.redditmedia.com',
  'www.redditstatic.com',
  'i.redd.it',
  'preview.redd.it',
]);

/**
 * A community icon URL that is safe to send to the client, or undefined.
 * Only https URLs on Reddit's own image hosts pass. The legacy API HTML-escapes
 * `&` in query strings, so that is undone first.
 */
export const safeIconUrl = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const decoded = raw.trim().replace(/&amp;/g, '&');
  if (decoded === '') {
    return undefined;
  }
  try {
    const url = new URL(decoded);
    return url.protocol === 'https:' && ICON_HOSTS.has(url.hostname)
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
};
