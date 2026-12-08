import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { MASCOT_MOODS } from './mascot-mood.js';

/**
 * A mood that no screen shows is dead art: its eyes, brows, mouth, poses and
 * keyframes still ship. This happened to `idle`, `oops` and `sleep` (planned,
 * then never wired up), so this test fails when a mood is added to
 * MASCOT_MOODS without a screen that shows it, or when the stylesheet and the
 * list drift apart.
 */
const clientDir = join(process.cwd(), 'src/client');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    const code = /\.tsx?$/.test(name) && !name.endsWith('.test.ts');
    return code ? [path] : [];
  });

/**
 * The files that choose a mood: those that deal with the mascot, other than
 * the drawing itself (mascot.tsx names every mood in its switches and tables).
 * mascot-mood.ts is one of them (its verdict and day rules pick moods), but
 * not its MASCOT_MOODS list, which names them all.
 */
const choosers = (): string =>
  sourceFiles(clientDir)
    .filter((file) => !file.endsWith('/ui/mascot.tsx'))
    .map((file) => readFileSync(file, 'utf8').replace(/export const MASCOT_MOODS = \[[^\]]*\] as const;/, ''))
    .filter((text) => /Mascot|mascot-mood/.test(text))
    .join('\n');

const css = readFileSync(join(clientDir, 'styles/16-mascot.css'), 'utf8');

describe('mascot moods', () => {
  it('each one is chosen by some screen', () => {
    const source = choosers();
    const unused = MASCOT_MOODS.filter((mood) => !new RegExp(`['"]${mood}['"]`).test(source));
    assert.deepEqual(unused, [], 'moods no screen shows: wire them up or delete them everywhere');
  });

  it('each one has a pose in the stylesheet', () => {
    const styled = new Set([...css.matchAll(/\.mood-([a-z]+)/g)].map((m) => m[1]));
    assert.deepEqual(
      MASCOT_MOODS.filter((mood) => !styled.has(mood)),
      [],
    );
  });

  it('the stylesheet styles no mood that is not in the list', () => {
    const known = new Set<string>(MASCOT_MOODS);
    const stale = [...new Set([...css.matchAll(/\.mood-([a-z]+)/g)].map((m) => m[1]))].filter(
      (name) => name !== undefined && !known.has(name),
    );
    assert.deepEqual(stale, []);
  });
});
