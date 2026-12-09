/**
 * Validation for the Journeys events the game client sends. These mirror the
 * checks in @devvit/analytics' Express router (which this Hono server cannot
 * mount), and are stricter in one way: `action` and `actionDetails` must be
 * the fixed values SubClash itself sends, so no personal data can be reported.
 */
import {
  isBattleDetails,
  isTutorialDetails,
  JOURNEY_ACTION_BATTLE_LOCKED,
  JOURNEY_ACTION_TUTORIAL,
  MAX_JOURNEY_SCORE,
} from '../shared/journey';

export type ProgressEvent = {
  journeyId: string;
  progress: number;
  action?: string;
  actionDetails?: string;
};

export type EndEvent = {
  journeyId: string;
  complete: boolean;
  game?: { win: boolean; score: number };
};

type Parsed<T> = { value: T } | { error: string };

const MAX_ID_LENGTH = 200;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_ID_LENGTH;

export const parseProgressEvent = (body: unknown): Parsed<ProgressEvent> => {
  if (!isRecord(body)) return { error: 'Expected a JSON object body.' };
  const { journeyId, progress, action, actionDetails } = body;
  if (!validId(journeyId)) return { error: 'journeyId is required.' };
  if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 1) {
    return { error: 'progress must be a number between 0 and 1.' };
  }
  if (action !== undefined && action !== JOURNEY_ACTION_BATTLE_LOCKED && action !== JOURNEY_ACTION_TUTORIAL) {
    return { error: 'action is not one SubClash reports.' };
  }
  // The details must belong to the action: `battle_2` goes with `battle_locked`,
  // `tutorial_skipped` with `tutorial`, and never the other way round.
  if (actionDetails !== undefined) {
    const known =
      typeof actionDetails === 'string' &&
      (action === JOURNEY_ACTION_TUTORIAL ? isTutorialDetails(actionDetails) : isBattleDetails(actionDetails));
    if (!known) return { error: 'actionDetails is not one SubClash reports.' };
  }
  return {
    value: {
      journeyId,
      progress,
      ...(action !== undefined ? { action } : {}),
      ...(actionDetails !== undefined ? { actionDetails } : {}),
    },
  };
};

export const parseEndEvent = (body: unknown): Parsed<EndEvent> => {
  if (!isRecord(body)) return { error: 'Expected a JSON object body.' };
  const { journeyId, complete, game } = body;
  if (!validId(journeyId)) return { error: 'journeyId is required.' };
  if (complete !== undefined && typeof complete !== 'boolean') return { error: 'complete must be a boolean.' };
  if (game === undefined) return { value: { journeyId, complete: complete ?? false } };
  if (!isRecord(game)) return { error: 'game must be an object.' };
  const { win, score } = game;
  if (typeof win !== 'boolean') return { error: 'game.win must be a boolean.' };
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > MAX_JOURNEY_SCORE) {
    return { error: `game.score must be a whole number from 0 to ${MAX_JOURNEY_SCORE}.` };
  }
  return { value: { journeyId, complete: complete ?? false, game: { win, score } } };
};
