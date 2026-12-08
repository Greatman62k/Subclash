// Pure helpers for the pitch-text fingerprint. No Devvit imports, so they are unit tested directly.
//
// Reddit's `edited` flag on a comment is the first defence against a pitch that was changed after a
// moderator approved it, but it fails open: a listing that leaves it out reads as "not edited". So when
// the app posts a pitch for a player it also keeps a short fingerprint of the text it posted, and the
// build compares the comment's current text with it. Only the fingerprint is kept, never the text.
import { createHash } from 'node:crypto';

/**
 * The text as it should be compared: line endings unified, trailing spaces on
 * each line and around the whole text dropped. Spaces inside a line and the
 * line breaks themselves are kept, because the pitch is read line by line.
 */
const normalize = (body: string): string =>
  body
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();

/** A short fingerprint of a pitch comment's text. */
export const pitchHash = (body: string): string =>
  createHash('sha256').update(normalize(body)).digest('hex').slice(0, 32);

/**
 * What is on record for a pitch comment.
 * - `unrecorded`: the app has no record of posting it, so a player wrote or pasted it.
 * - `unhashed`: the app posted it, but before fingerprints were kept (or the record is unreadable).
 * - `hashed`: the app posted it and kept this fingerprint.
 */
export type PitchRecord =
  | { kind: 'unrecorded' }
  | { kind: 'unhashed' }
  | { kind: 'hashed'; hash: string };

/** Reads the stored reference of a posted comment. Anything that is not a pitch reference is `unrecorded`. */
export const pitchRecordFrom = (raw: string | undefined | null): PitchRecord => {
  if (!raw) {
    return { kind: 'unrecorded' };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    // A reference that cannot be read cannot vouch for the text.
    return { kind: 'unhashed' };
  }
  if (typeof value !== 'object' || value === null) {
    return { kind: 'unhashed' };
  }
  const reference = value as Record<string, unknown>;
  if (reference['action'] !== 'pitch') {
    return { kind: 'unrecorded' };
  }
  const hash = reference['pitchHash'];
  return typeof hash === 'string' && hash !== '' ? { kind: 'hashed', hash } : { kind: 'unhashed' };
};

export type PitchVerdict = 'ok' | 'changed' | 'unverified';

/**
 * Whether a pitch comment's current text can be trusted to be what was posted.
 * - A pitch the players wrote or pasted themselves has nothing to compare with, so only Reddit's
 *   edited flag covers it. The app cannot post for a player until Reddit approves it for that,
 *   and until then every pitch is pasted by hand, so these cannot be refused.
 * - A pitch the app posted before fingerprints were kept is unverified, and is not used.
 * - A fingerprinted pitch must still match it.
 */
export const judgePitch = (record: PitchRecord, body: string): PitchVerdict => {
  switch (record.kind) {
    case 'unrecorded':
      return 'ok';
    case 'unhashed':
      return 'unverified';
    case 'hashed':
      return record.hash === pitchHash(body) ? 'ok' : 'changed';
  }
};
