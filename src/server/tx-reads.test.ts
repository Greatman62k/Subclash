import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

/**
 * A client returned by `redis.watch()` queues commands and returns itself: its
 * `get`, `hGet` and `hGetAll` never resolve to a value. Reads made while keys are
 * watched must go through the plain `redis` client; only `multi`, writes,
 * `exec` and `unwatch` belong on the watched client.
 */
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });

describe('watched redis clients', () => {
  it('are never used to read values', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(join(process.cwd(), 'src/server'))) {
      const text = readFileSync(file, 'utf8');
      const names = [
        ...text.matchAll(/(?:const|let)\s+(\w+)\s*=\s*await\s+redis\.watch\(/g),
      ].map((m) => m[1]);
      for (const name of new Set(names)) {
        const read = new RegExp(`\\b${name}\\.(get|hGet|hGetAll)\\(`);
        if (read.test(text)) offenders.push(`${file} (${name})`);
      }
    }
    assert.deepEqual(offenders, []);
  });
});
