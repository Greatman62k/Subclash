import { describe, it } from 'node:test';
import assert from 'node:assert';
import { formatPitch, parsePitch } from '../shared/game.js';
import { judgePitch, pitchHash, pitchRecordFrom } from './pitch-hash.js';

const pitch = { a: 'cats', b: 'dogs', metric: 'avgComments:month:fewer' };
const posted = formatPitch(pitch);
const hashed = (text: string) => ({ kind: 'hashed' as const, hash: pitchHash(text) });

describe('pitchHash', () => {
  it('is stable and short', () => {
    assert.strictEqual(pitchHash(posted), pitchHash(posted));
    assert.match(pitchHash(posted), /^[0-9a-f]{32}$/);
  });

  it('ignores line-ending and trailing-space differences Reddit may introduce', () => {
    assert.strictEqual(pitchHash(posted), pitchHash(`${posted}\n`));
    assert.strictEqual(pitchHash(posted), pitchHash(posted.replace(/\n/g, '\r\n')));
    assert.strictEqual(pitchHash(posted), pitchHash(posted.replace(/\n/g, '  \n')));
  });

  it('changes when the words, the numbers of lines or the order change', () => {
    assert.notStrictEqual(pitchHash(posted), pitchHash(posted.replace('lower wins', 'higher wins')));
    assert.notStrictEqual(pitchHash(posted), pitchHash(posted.replace('cats', 'dogs')));
    assert.notStrictEqual(pitchHash(posted), pitchHash(`${posted}\n\nextra`));
    assert.notStrictEqual(pitchHash('a\nb'), pitchHash('a b'));
  });
});

describe('pitchRecordFrom', () => {
  it('is unrecorded when nothing is stored', () => {
    assert.deepStrictEqual(pitchRecordFrom(undefined), { kind: 'unrecorded' });
    assert.deepStrictEqual(pitchRecordFrom(null), { kind: 'unrecorded' });
    assert.deepStrictEqual(pitchRecordFrom(''), { kind: 'unrecorded' });
  });

  it('reads a pitch reference with and without a fingerprint', () => {
    const base = { postId: 't3_x', username: 'u', action: 'pitch', createdAt: 1 };
    assert.deepStrictEqual(pitchRecordFrom(JSON.stringify({ ...base, pitchHash: 'abc' })), { kind: 'hashed', hash: 'abc' });
    assert.deepStrictEqual(pitchRecordFrom(JSON.stringify(base)), { kind: 'unhashed' });
    assert.deepStrictEqual(pitchRecordFrom(JSON.stringify({ ...base, pitchHash: '' })), { kind: 'unhashed' });
    assert.deepStrictEqual(pitchRecordFrom(JSON.stringify({ ...base, pitchHash: 7 })), { kind: 'unhashed' });
  });

  it('does not treat another kind of posted comment as a pitch record', () => {
    assert.deepStrictEqual(
      pitchRecordFrom(JSON.stringify({ postId: 't3_x', username: 'u', action: 'share', createdAt: 1 })),
      { kind: 'unrecorded' }
    );
  });

  it('cannot vouch for a record it cannot read', () => {
    assert.deepStrictEqual(pitchRecordFrom('{not json'), { kind: 'unhashed' });
    assert.deepStrictEqual(pitchRecordFrom('42'), { kind: 'unhashed' });
    assert.deepStrictEqual(pitchRecordFrom('null'), { kind: 'unhashed' });
  });
});

describe('judgePitch', () => {
  it('accepts the text the app posted', () => {
    assert.strictEqual(judgePitch(hashed(posted), posted), 'ok');
    assert.strictEqual(judgePitch(hashed(posted), `${posted}\n`), 'ok');
  });

  it('refuses a pitch changed after it was posted, even if the edited flag never said so', () => {
    const changed = posted.replace('lower wins', 'higher wins');
    assert.strictEqual(judgePitch(hashed(posted), changed), 'changed');
    // The change is real: it reads as a different battle.
    assert.notStrictEqual(parsePitch(changed)?.metric, parsePitch(posted)?.metric);
  });

  it('does not use a pitch the app posted before fingerprints were kept', () => {
    assert.strictEqual(judgePitch({ kind: 'unhashed' }, posted), 'unverified');
  });

  it('leaves a pitch the player wrote or pasted to the edited flag alone', () => {
    assert.strictEqual(judgePitch({ kind: 'unrecorded' }, 'r/cats vs r/dogs'), 'ok');
  });
});
