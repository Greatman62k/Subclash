import type { ErrorBody } from '../../../shared/game';

/**
 * Stands in for a logged-out viewer so state can still load. Reddit usernames
 * cannot contain spaces or parentheses, so this never matches a real account
 * (a plain word like "anonymous" could).
 */
export const LOGGED_OUT_NAME = '(logged out)';

export const fail = (message: string): ErrorBody => ({ status: 'error', message });
