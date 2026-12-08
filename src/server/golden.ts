import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Golden files: a whole API response, committed, that a later change must
 * reproduce exactly. They exist for the refactors that are meant to change how
 * a response is built and nothing about what it says (batches 2 to 4): if one
 * differs, either the refactor changed behavior or the behavior was meant to
 * change, and then the file is regenerated on purpose:
 *
 *   UPDATE_GOLDEN=1 npx jiti src/server/<the test file>
 *
 * and the diff of the golden file is reviewed like any other change. A missing
 * golden file fails (it is never written silently), so CI cannot pass by
 * creating the thing it is meant to compare against.
 */
// Next to this file, so the tests find them from any working directory.
const GOLDEN_DIR = join(fileURLToPath(new URL('.', import.meta.url)), 'golden');

export const matchesGolden = (name: string, actual: unknown): void => {
  const path = join(GOLDEN_DIR, `${name}.json`);
  // Through JSON, so what is compared is what a client would receive.
  const wire: unknown = JSON.parse(JSON.stringify(actual));
  if (process.env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(path, `${JSON.stringify(wire, null, 2)}\n`);
    return;
  }
  assert.ok(existsSync(path), `no golden file for "${name}". Review the response, then create it with UPDATE_GOLDEN=1`);
  const expected: unknown = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(wire, expected, `response differs from golden/${name}.json (UPDATE_GOLDEN=1 regenerates it, if the change is intended)`);
};
