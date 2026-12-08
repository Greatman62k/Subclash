/** Aggregate fields reconstructed from the authoritative per-user play hash. */
export type AggregateCounts = {
  n: number;
  a0: number;
  b0: number;
  a1: number;
  b1: number;
  a2: number;
  b2: number;
};

const empty = (): AggregateCounts => ({ n: 0, a0: 0, b0: 0, a1: 0, b1: 0, a2: 0, b2: 0 });

/**
 * Rebuild crowd totals from the serialized player submissions. This is used
 * once to heal aggregates written by the former claim-then-increment flow.
 * Invalid or incomplete legacy records are ignored rather than guessed.
 */
export const aggregateFromPlays = (records: string[]): AggregateCounts => {
  const counts = empty();
  for (const raw of records) {
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== 'object' || value === null) continue;
      const picks = (value as Record<string, unknown>)['picks'];
      if (!Array.isArray(picks) || picks.length !== 3) continue;
      const valid = picks.every((pick) => {
        if (typeof pick !== 'object' || pick === null) return false;
        const item = pick as Record<string, unknown>;
        return (item['side'] === 'A' || item['side'] === 'B') &&
          typeof item['guessA'] === 'number' && Number.isSafeInteger(item['guessA']) &&
          item['guessA'] >= 0 && item['guessA'] <= 100;
      });
      if (!valid) continue;
      counts.n += 1;
      picks.forEach((pick, index) => {
        const side = (pick as Record<string, unknown>)['side'];
        if (side === 'A') counts[`a${index}` as 'a0' | 'a1' | 'a2'] += 1;
        else counts[`b${index}` as 'b0' | 'b1' | 'b2'] += 1;
      });
    } catch {
      // A malformed legacy record is not a valid game submission.
    }
  }
  return counts;
};
