import { describe, it } from 'node:test';
import assert from 'node:assert';
import { safeIconUrl } from './icons.js';

describe('safeIconUrl', () => {
  it('accepts https icons on Reddit image hosts', () => {
    const url =
      'https://styles.redditmedia.com/t5_5wa5ww/styles/communityIcon_wyopomb2xb0a1.png';
    assert.strictEqual(safeIconUrl(url), url);
    assert.ok(safeIconUrl('https://i.redd.it/foo.jpg'));
    assert.ok(safeIconUrl('https://www.redditstatic.com/avatars/a.png'));
  });

  it('undoes the HTML-escaped ampersands of the legacy API', () => {
    assert.strictEqual(
      safeIconUrl('https://styles.redditmedia.com/t5_x/i.png?width=256&amp;s=abc'),
      'https://styles.redditmedia.com/t5_x/i.png?width=256&s=abc'
    );
  });

  it('rejects other hosts, http, empty and non-strings', () => {
    assert.strictEqual(safeIconUrl('https://evil.example/icon.png'), undefined);
    assert.strictEqual(
      safeIconUrl('https://styles.redditmedia.com.evil.example/i.png'),
      undefined
    );
    assert.strictEqual(
      safeIconUrl('http://styles.redditmedia.com/i.png'),
      undefined
    );
    assert.strictEqual(safeIconUrl('javascript:alert(1)'), undefined);
    assert.strictEqual(safeIconUrl(''), undefined);
    assert.strictEqual(safeIconUrl(undefined), undefined);
    assert.strictEqual(safeIconUrl(42), undefined);
  });
});
