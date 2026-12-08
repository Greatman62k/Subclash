import { describe, it } from 'node:test';
import assert from 'node:assert';
import { MUTE_KEY, readMuted, writeMuted } from './sound-prefs.js';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
};

describe('mute preference', () => {
  it('is on until the player mutes', () => {
    assert.strictEqual(readMuted(memory()), false);
  });

  it('remembers muting and unmuting', () => {
    const store = memory();
    writeMuted(store, true);
    assert.strictEqual(store.getItem(MUTE_KEY), '1');
    assert.strictEqual(readMuted(store), true);
    writeMuted(store, false);
    assert.strictEqual(readMuted(store), false);
  });

  it('never throws when storage is missing or refuses', () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
    };
    assert.strictEqual(readMuted(null), false);
    assert.strictEqual(readMuted(broken), false);
    assert.doesNotThrow(() => writeMuted(null, true));
    assert.doesNotThrow(() => writeMuted(broken, true));
  });
});
