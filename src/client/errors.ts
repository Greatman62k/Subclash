// Pure helpers for failed requests: no browser APIs, so they are unit tested.

/** An HTTP failure that keeps its status so the UI can react (e.g. 401 = logged out). Status 0 means the request never got an answer. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export const NETWORK_MESSAGE = 'Could not reach SubClash. Check your connection and try again.';
export const TIMEOUT_MESSAGE = 'This is taking too long. Check your connection and try again.';

/** The error for a request that got no answer: a timeout, or no connection. */
export const networkError = (timedOut: boolean): ApiError =>
  new ApiError(timedOut ? TIMEOUT_MESSAGE : NETWORK_MESSAGE, 0);

export const isLoggedOutError = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;

/** The edition closed while the player was picking (the server answers 409). */
export const isClosedError = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 409;

/**
 * A failure that may pass on its own: no answer at all, "still being posted"
 * (425), rate limited (429) or a server error. A request the server already
 * understood and refused (400, 401, 403, 409) will not.
 */
export const isTransientError = (error: unknown): boolean => {
  if (!(error instanceof ApiError)) {
    return true;
  }
  return error.status === 0 || error.status === 425 || error.status === 429 || error.status >= 500;
};

/**
 * What a failed "post as the player" request means for the player.
 * - `login`: not logged in.
 * - `not-enabled`: the server says posting as the player is not available, so
 *   nothing was posted and copying the text is the right fallback.
 * - `unsure`: no answer, still in progress, or a server error. The comment may
 *   already exist, so the player must not be told to paste a second copy.
 * - `rejected`: the server refused it; its own message says why.
 */
export type PostFailure = 'login' | 'not-enabled' | 'unsure' | 'rejected';

export const postFailure = (error: unknown): PostFailure => {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'login';
    if (error.status === 403) return 'not-enabled';
  }
  return isTransientError(error) ? 'unsure' : 'rejected';
};

/** Milliseconds to wait before retry number `attempt` (1 is the first retry): 0.4 s then 0.8 s, spread by +/-50% so retries do not arrive together. */
export const retryDelayMs = (attempt: number, random: () => number = Math.random): number =>
  400 * 2 ** (attempt - 1) * (0.5 + random());

/** `ms` spread by +/-`ratio`, so a crowd of players that started together drift apart. */
export const jittered = (ms: number, ratio = 0.2, random: () => number = Math.random): number =>
  ms * (1 - ratio + 2 * ratio * random());
