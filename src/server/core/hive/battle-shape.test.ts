import assert from 'node:assert/strict';
import test from 'node:test';
import { isBattleDef } from './battle-shape';

const old = {
  a: 'cats',
  b: 'dogs',
  metric: 'topScore',
  seed: 50,
  statA: 900,
  statB: 400,
  topA: null,
  topB: null,
};

test('a battle stored before question, unit and winner existed is still valid', () => {
  assert.equal(isBattleDef(old), true);
  for (const metric of ['topScore', 'buzz', 'size']) {
    assert.equal(isBattleDef({ ...old, metric }), true);
  }
});

test('a battle that carries a question, unit and winner is valid', () => {
  assert.equal(
    isBattleDef({ ...old, question: 'Who has more?', unit: 'members', winner: 'A' }),
    true
  );
  assert.equal(isBattleDef({ ...old, winner: 'draw' }), true);
});

test('an unknown metric id is only accepted when the battle describes itself', () => {
  assert.equal(isBattleDef({ ...old, metric: 'words:cat:week:more' }), false);
  assert.equal(
    isBattleDef({ ...old, metric: 'words:cat:week:more', question: 'Who says cat more?', unit: 'mentions' }),
    true
  );
});

test('rejects malformed snapshot fields', () => {
  assert.equal(isBattleDef({ ...old, winner: 'C' }), false);
  assert.equal(isBattleDef({ ...old, question: 7 }), false);
  assert.equal(isBattleDef({ ...old, unit: {} }), false);
  assert.equal(isBattleDef({ ...old, statA: '900' }), false);
  assert.equal(isBattleDef(null), false);
});
