import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

/**
 * Every Redis key is named once, in core/hive/keys.ts. The expiry and purge
 * lists (core/hive/post-meta.ts) and the code that reads and writes a key must
 * share that one name: a second copy typed out by hand can be renamed in one
 * place and not the other, and a key that is no longer purged or expired fails
 * with no error at all. This fails on a key template written out anywhere else.
 */
const serverDir = join(process.cwd(), 'src/server');
const KEYS_FILE = join(serverDir, 'core/hive/keys.ts');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') && path !== KEYS_FILE ? [path] : [];
  });

/**
 * The namespaces keys.ts owns: the per-edition (`h:`, `post:`, `takes*:`, `day:`,
 * `daily:`), per-player (`user:`, `test:`) and pitch (`pitch-*:`, `user-comment:`)
 * keys. Each is read, written and expired or purged from several files, so each
 * needs its one shared name. A template with no spaces, naming one of them and
 * interpolating, is a key typed out by hand. (A namespace that is read and written
 * in a single file, such as `stats:`, `community:` and `recap:guard:`, keeps its one
 * helper there, and a claim marker such as `done:v3:${id}` is a value, not a key.)
 */
const KEY_TEMPLATE =
  /`(?:h|post|takes|takes-generation|takes-refresh|daily|day|user|test|pitch-attempt|pitch-comment|user-comment):(?:[a-z0-9-]+:)*\$\{[^}`]+\}[^`\s]*`/g;

/** The two global keys that are plain strings rather than templates. */
const GLOBAL_KEYS = ["'recap:pending'", "'announced'"];

const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('Redis keys', () => {
  it('are built only in core/hive/keys.ts', () => {
    const found: string[] = [];
    for (const file of sourceFiles(serverDir)) {
      const text = withoutComments(readFileSync(file, 'utf8'));
      for (const match of text.matchAll(KEY_TEMPLATE)) {
        found.push(`${file.slice(serverDir.length + 1)}: ${match[0]}`);
      }
      for (const literal of GLOBAL_KEYS) {
        if (text.includes(literal)) found.push(`${file.slice(serverDir.length + 1)}: ${literal}`);
      }
    }
    assert.deepEqual(found, [], 'add a helper to core/hive/keys.ts and use it here');
  });

  it('the guard itself catches a key written out by hand', () => {
    assert.ok('`post:${id}:deleted`'.match(KEY_TEMPLATE));
    assert.ok('`h:${postId}:chart`'.match(KEY_TEMPLATE));
    assert.ok('`takes:${postId}`'.match(KEY_TEMPLATE));
    assert.equal('`Error creating post: ${error}`'.match(KEY_TEMPLATE), null);
    assert.equal('`${prefix}:${id}`'.match(KEY_TEMPLATE), null);
    assert.equal('`done:v3:${commentId}`'.match(KEY_TEMPLATE), null);
    assert.ok('`takes-refresh:${postId}`'.match(KEY_TEMPLATE));
    assert.ok('`daily:${day}:creation`'.match(KEY_TEMPLATE));
  });
});
