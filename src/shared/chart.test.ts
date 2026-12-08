import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { Battle } from './game';
import { extractTake, shareText } from './game';
import {
  CHART_PROMPTS,
  cellLabel,
  chartLine,
  chartRecapLine,
  chartSubject,
  chartVerdict,
  isCell,
  type Chart,
} from './chart.js';

const battle = (a: string, b: string, kind: Battle['kind']): Battle =>
  ({ a, b, metric: 'size', ...(kind ? { kind } : {}) }) as Battle;

const classic = { ...CHART_PROMPTS[0]!, community: 'cats' };
const votes = (...cells: number[]): number[] => {
  const counts = Array<number>(9).fill(0);
  for (const c of cells) counts[c] = (counts[c] ?? 0) + 1;
  return counts;
};
const chart = (counts: number[], mine: number | null): Chart => ({
  ...classic,
  mine,
  counts: mine === null ? null : counts,
  voters: counts.reduce((s, n) => s + n, 0),
});

describe('alignment chart', () => {
  it('only ever picks a curated community that is not a country', () => {
    const day = [
      battle('Kenya', 'Nigeria', 'rivalry'),
      battle('newsub', 'othersub', 'trending'),
      battle('pitched', 'alsopitched', 'pitch'),
      battle('cats', 'dogs', 'rivalry'),
    ];
    for (let d = 0; d < 20; d++) {
      assert.ok(['cats', 'dogs'].includes(chartSubject(d, day)!.community));
    }
    assert.strictEqual(chartSubject(0, day.slice(0, 3)), null);
  });

  it('names squares and rejects anything off the grid', () => {
    assert.strictEqual(cellLabel(classic, 2), 'Chaotic good');
    assert.strictEqual(cellLabel(classic, 4), 'True neutral');
    assert.strictEqual(cellLabel(classic, 8), 'Chaotic evil');
    for (const bad of [-1, 9, 1.5, '1', null, Number.NaN]) {
      assert.strictEqual(isCell(bad), false);
    }
  });

  it('words the reveal honestly at low counts', () => {
    assert.match(chartVerdict(chart(votes(2), 2)), /first to place/);
    assert.strictEqual(
      chartVerdict(chart(votes(2, 2, 4), 2)),
      'The top square is Chaotic good, with 67% (early read).'
    );
    assert.match(chartVerdict(chart(votes(2, 4), 2)), /^Tied between/);
    assert.match(chartVerdict(chart(votes(1, 2, 4), 2)), /^No square is ahead/);
  });

  it('recaps only with enough votes and a clear leader', () => {
    assert.strictEqual(chartRecapLine(classic, votes(2, 2)), null);
    assert.strictEqual(chartRecapLine(classic, votes(1, 2, 4)), null);
    assert.match(chartRecapLine(classic, votes(2, 2, 4))!, /Chaotic good/);
  });

  it('adds the placement to a comment and keeps the hot take last', () => {
    const mine = {
      total: 200,
      maxTotal: 300,
      streak: 1,
      upset: null,
      fight: null,
      battles: [],
    };
    const line = chartLine(chart(votes(2), 2));
    const text = shareText(1, mine, 'Cats run this place', line);
    assert.ok(text.includes('I put r/cats in **Chaotic good**.'));
    assert.strictEqual(extractTake(text), 'Cats run this place');
    assert.strictEqual(chartLine(chart(votes(), null)), '');
  });
});
