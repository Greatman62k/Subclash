import assert from 'node:assert/strict';
import test from 'node:test';
import { accumulateWarResults } from './war-utils';

const battle = (a: string, b: string, statA: number, statB: number, icons: { iconA?: string; iconB?: string } = {}) => ({
  a, b, statA, statB, ...icons,
});

test('accumulates repeated community wins and losses on top of existing totals', () => {
  const result = accumulateWarResults([
    battle('Cats', 'Dogs', 20, 10),
    battle('Cats', 'Birds', 30, 5),
    battle('Fish', 'Dogs', 2, 8),
  ], {
    wins: { cats: '5', dogs: '7' },
    losses: { dogs: '3', birds: '4' },
  });

  assert.equal(result.wins.cats, '7');
  assert.equal(result.wins.dogs, '8');
  assert.equal(result.losses.dogs, '4');
  assert.equal(result.losses.birds, '5');
  assert.equal(result.losses.fish, '1');
});

test('does not record draws and only emits available icon updates', () => {
  const result = accumulateWarResults([
    battle('Cats', 'Dogs', 10, 10, { iconA: 'https://styles.redditmedia.com/cats.png' }),
    battle('Cats', 'Birds', 20, 10, { iconA: 'https://styles.redditmedia.com/cats-new.png', iconB: 'https://styles.redditmedia.com/birds.png' }),
  ], { wins: {}, losses: {} });

  assert.equal(result.wins.cats, '1');
  assert.equal(result.losses.birds, '1');
  assert.equal(result.icons.cats, 'https://styles.redditmedia.com/cats-new.png');
  assert.equal(result.icons.birds, 'https://styles.redditmedia.com/birds.png');
});
