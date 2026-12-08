import { describe, it } from 'node:test';
import assert from 'node:assert';
import { settings } from '@devvit/web/server';
import { loadAllowedWords, loadBannedWords } from './core/banned-words.js';
import { checkWord } from '../shared/game.js';

// loadBannedWords against a patched settings store (the real client needs Devvit).
const real = settings as unknown as { get: (name: string) => Promise<unknown> };
const original = real.get;
const withSettings = async <T>(get: (name: string) => Promise<unknown>, run: () => Promise<T>): Promise<T> => {
  real.get = get;
  const error = console.error;
  console.error = () => undefined;
  try {
    return await run();
  } finally {
    real.get = original;
    console.error = error;
  }
};

describe('loadBannedWords', () => {
  it('reads both settings, and the allow-list wins', async () => {
    const list = await withSettings(
      async (name) => ({ bannedWords: 'spoiler, karen', allowedWords: 'karen, scunthorpe' })[name],
      loadBannedWords
    );
    assert.strictEqual(checkWord('spoiler', [], list), 'banned');
    assert.strictEqual(checkWord('karen', [], list), null);
    assert.strictEqual(checkWord('scunthorpe', [], list), null);
    assert.strictEqual(checkWord('fuck', [], list), 'banned');
  });

  it('counts an unset setting as empty', async () => {
    const list = await withSettings(async () => undefined, loadBannedWords);
    assert.strictEqual(checkWord('pizza', [], list), null);
    assert.strictEqual(checkWord('fuck', [], list), 'banned');
  });

  it('keeps the other setting when one cannot be read', async () => {
    const unreadableBan = await withSettings(
      async (name) => {
        if (name === 'bannedWords') throw new Error('boom');
        return 'scunthorpe';
      },
      loadBannedWords
    );
    assert.strictEqual(checkWord('scunthorpe', [], unreadableBan), null);
    assert.strictEqual(checkWord('fuck', [], unreadableBan), 'banned', 'the built-in list still applies');

    const unreadableAllow = await withSettings(
      async (name) => {
        if (name === 'allowedWords') throw new Error('boom');
        return 'spoiler';
      },
      loadBannedWords
    );
    assert.strictEqual(checkWord('spoiler', [], unreadableAllow), 'banned');
  });
});

describe('loadAllowedWords', () => {
  it('gives the form just the allowed words', async () => {
    const words = await withSettings(
      async (name) => ({ bannedWords: 'spoiler', allowedWords: 'Scunthorpe, hello' })[name],
      loadAllowedWords
    );
    assert.deepStrictEqual(words, ['scunthorpe', 'hello']);
  });

  it('is empty when nothing is set or it cannot be read', async () => {
    assert.deepStrictEqual(await withSettings(async () => undefined, loadAllowedWords), []);
    assert.deepStrictEqual(await withSettings(async () => { throw new Error('boom'); }, loadAllowedWords), []);
  });
});
