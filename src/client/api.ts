import type {
  ChartRequest,
  CommunityCheck,
  CommentRequest,
  GameState,
  LiveState,
  PitchRequest,
  PlayRequest,
  SplashState,
  Take,
} from '../shared/game';

import { ApiError, isTransientError, networkError, retryDelayMs } from './errors';

export { ApiError, isClosedError, isLoggedOutError } from './errors';

const REQUEST_TIMEOUT_MS = 20_000;

/** A request that fails without an answer (timeout, offline) becomes an ApiError with a message a player can read. */
const request = async (path: string, init?: RequestInit): Promise<Response> => {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    return await fetch(path, { ...init, signal: controller.signal });
  } catch {
    throw networkError(timedOut);
  } finally {
    window.clearTimeout(timeout);
  }
};

const readState = async <T = GameState>(res: Response): Promise<T> => {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body: { message?: string } = await res.json();
      if (body.message) {
        message = body.message;
      }
    } catch {
      // keep the default message
    }
    throw new ApiError(message, res.status);
  }
  try {
    return await res.json() as T;
  } catch {
    throw new ApiError('Got an unexpected reply from SubClash. Try again.', 502);
  }
};

const send = (path: string, body?: object): Promise<Response> => {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) {
    init.body = JSON.stringify(body);
  }
  return request(path, init);
};

let stateRequest: Promise<GameState> | null = null;
export const fetchState = (): Promise<GameState> => {
  if (stateRequest) return stateRequest;
  const requestPromise = request('/api/game/state').then(readState);
  stateRequest = requestPromise;
  void requestPromise.finally(() => {
    if (stateRequest === requestPromise) stateRequest = null;
  }).catch(() => { /* The original caller receives the request error. */ });
  return requestPromise;
};

const liveRequests = new Map<boolean, Promise<LiveState>>();
/** A compact refresh of the changing result; chart counts are requested only after the player's vote. */
export const fetchLiveState = (includeChartCounts = false): Promise<LiveState> => {
  const existing = liveRequests.get(includeChartCounts);
  if (existing) return existing;
  const path = includeChartCounts ? '/api/game/live?chart=1' : '/api/game/live';
  const promise = request(path).then((res) => readState<LiveState>(res));
  liveRequests.set(includeChartCounts, promise);
  void promise.finally(() => {
    if (liveRequests.get(includeChartCounts) === promise) liveRequests.delete(includeChartCounts);
  }).catch(() => { /* The original caller receives the request error. */ });
  return promise;
};

let splashRequest: Promise<SplashState> | null = null;
export const fetchSplashState = (): Promise<SplashState> => {
  if (splashRequest) return splashRequest;
  const promise = request('/api/game/summary').then((res) => readState<SplashState>(res));
  splashRequest = promise;
  void promise.finally(() => { if (splashRequest === promise) splashRequest = null; })
    .catch(() => { /* The original caller receives the request error. */ });
  return promise;
};

export const fetchTakes = async (): Promise<Take[]> => {
  const res = await request('/api/game/takes');
  if (!res.ok) return [];
  return await res.json();
};

const PLAY_ATTEMPTS = 3;
/** No new attempt starts after this long, so a player is never left waiting for minutes. */
const PLAY_RETRY_BUDGET_MS = 30_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Locks in the picks. The server stores a play once and answers a repeat with
 * the stored play, so a failed attempt (no answer, a server error, a busy
 * moment when many players lock in together) is retried a couple of times with
 * a short random pause before the player sees an error.
 */
export const play = async (body: PlayRequest): Promise<GameState> => {
  const startedAt = Date.now();
  for (let attempt = 1; ; attempt++) {
    try {
      return await readState(await send('/api/game/play', body));
    } catch (error) {
      if (attempt >= PLAY_ATTEMPTS || !isTransientError(error) || Date.now() - startedAt > PLAY_RETRY_BUDGET_MS) {
        throw error;
      }
      await sleep(retryDelayMs(attempt));
    }
  }
};

export const postComment = async (body: CommentRequest): Promise<GameState> =>
  readState(await send('/api/game/comment', body));

export const postPitch = async (body: PitchRequest): Promise<GameState> =>
  readState(await send('/api/game/pitch', body));

/** Can this community fight? Called once the player pauses typing a name. */
export const checkCommunity = async (name: string): Promise<CommunityCheck> =>
  readState<CommunityCheck>(await request(`/api/game/community?name=${encodeURIComponent(name)}`));

/** A list that is only a convenience: empty when it cannot be read, and `forget` clears the cache so the next call tries again. */
const fetchList = async (path: string, forget: () => void): Promise<string[]> => {
  try {
    const res = await request(path);
    if (res.ok) {
      const list: unknown = await res.json();
      if (Array.isArray(list)) return list.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // fall through to the empty list
  }
  forget();
  return [];
};

let communitiesRequest: Promise<string[]> | null = null;
/** Communities other players have pitched, fetched once per session. */
export const fetchCommunities = (): Promise<string[]> => {
  communitiesRequest ??= fetchList('/api/game/communities', () => { communitiesRequest = null; });
  return communitiesRequest;
};

let allowedWordsRequest: Promise<string[]> | null = null;
/** Words the moderators allow in a word-count pitch, fetched once per session. Empty if it cannot be read. */
export const fetchAllowedWords = (): Promise<string[]> => {
  allowedWordsRequest ??= fetchList('/api/game/pitch/allowed-words', () => { allowedWordsRequest = null; });
  return allowedWordsRequest;
};

export const placeChart = async (body: ChartRequest): Promise<GameState> =>
  readState(await send('/api/game/chart', body));

/** Explicit, opt-in subscription action; the server confirms success. */
export const subscribeToSubreddit = async (): Promise<void> => {
  await readState<{ status: string }>(await send('/api/game/subscribe'));
};
