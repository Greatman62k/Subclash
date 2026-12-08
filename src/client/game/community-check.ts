import { useEffect, useState } from 'react';
import type { CommunityReason } from '../../shared/game';
import { cleanSubName } from '../../shared/game';
import { checkCommunity } from '../api';

export type FieldCheck =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ok'; name: string }
  | { state: 'bad'; reason: CommunityReason };

/** How long the player must pause before a name is looked up. */
const PAUSE_MS = 700;

// Answers already received this session, so retyping a name costs nothing.
const answers = new Map<string, FieldCheck>();

/**
 * Whether the community typed in a field can fight. Names the game already
 * knows to be good (`known`, lower case) are accepted on the spot; any other
 * well-formed name is looked up once, after the player pauses typing.
 */
export const useCommunityCheck = (raw: string, known: ReadonlySet<string>): FieldCheck => {
  const name = cleanSubName(raw);
  const key = name === null ? null : name.toLowerCase();
  const [settled, setSettled] = useState<{ key: string; check: FieldCheck } | null>(null);

  useEffect(() => {
    if (name === null || key === null || known.has(key) || answers.has(key)) return;
    let live = true;
    const timer = window.setTimeout(() => {
      checkCommunity(name)
        .then((result) => {
          const check: FieldCheck = result.ok
            ? { state: 'ok', name: result.name }
            : { state: 'bad', reason: result.reason ?? 'not_found' };
          answers.set(key, check);
          if (live) setSettled({ key, check });
        })
        // A failed lookup (offline, rate limit) must never block the pitch: the
        // server checks again when it is posted.
        .catch(() => {
          if (live) setSettled({ key, check: { state: 'idle' } });
        });
    }, PAUSE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [name, key, known]);

  if (name === null || key === null) return { state: 'idle' };
  if (known.has(key)) return { state: 'ok', name };
  const answered = answers.get(key);
  if (answered) return answered;
  return settled !== null && settled.key === key ? settled.check : { state: 'checking' };
};
