// Pure check for a stored battle. No Devvit imports, so it is unit tested directly.

import { BATTLE_KINDS, isLegacyMetric } from '../../../shared/game';
import type { BattleDef } from '../../content';

const isPostRef = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v: Record<string, unknown> = { ...value };
  return (
    typeof v['title'] === 'string' &&
    typeof v['score'] === 'number' &&
    typeof v['comments'] === 'number' &&
    typeof v['url'] === 'string'
  );
};

const isOptionalString = (value: unknown): boolean =>
  value === undefined || typeof value === 'string';

/**
 * A metric id is fine when it is one of the three original ids, or when the
 * battle describes itself (it carries its own question and unit). That way a
 * metric added later, or one left behind by a rollback, never makes the whole
 * post unreadable. One bad battle used to blank the edition and, worse, made
 * finalizePost mark it finalized without scoring anyone.
 */
const isJudgedOn = (v: Record<string, unknown>): boolean =>
  isLegacyMetric(v['metric']) ||
  (typeof v['metric'] === 'string' && typeof v['question'] === 'string' && typeof v['unit'] === 'string');

export const isBattleDef = (value: unknown): value is BattleDef => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v: Record<string, unknown> = { ...value };
  return (
    typeof v['a'] === 'string' &&
    typeof v['b'] === 'string' &&
    isJudgedOn(v) &&
    typeof v['seed'] === 'number' &&
    typeof v['statA'] === 'number' &&
    typeof v['statB'] === 'number' &&
    (v['topA'] === null || isPostRef(v['topA'])) &&
    (v['topB'] === null || isPostRef(v['topB'])) &&
    (v['author'] === undefined || typeof v['author'] === 'string') &&
    (v['pitchCommentId'] === undefined || typeof v['pitchCommentId'] === 'string') &&
    // Posts made before these fields existed simply don't have them.
    isOptionalString(v['lore']) &&
    isOptionalString(v['iconA']) &&
    isOptionalString(v['iconB']) &&
    isOptionalString(v['question']) &&
    isOptionalString(v['unit']) &&
    (v['winner'] === undefined || v['winner'] === 'A' || v['winner'] === 'B' || v['winner'] === 'draw') &&
    (v['kind'] === undefined || BATTLE_KINDS.some((k) => k === v['kind']))
  );
};
