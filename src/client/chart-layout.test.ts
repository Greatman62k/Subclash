import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  DEFAULT_CHART_W,
  MAX_CHART_W,
  MIN_CHART_W,
  clampChartWidth,
  fitName,
  fitPair,
  type Measure,
  namesFitOneLine,
  noteLines,
} from './chart-layout.js';

describe('clampChartWidth', () => {
  it('keeps a real width, rounded', () => {
    assert.strictEqual(clampChartWidth(293.6), 294);
    assert.strictEqual(clampChartWidth(242), 242);
  });

  it('keeps it inside the range', () => {
    assert.strictEqual(clampChartWidth(50), MIN_CHART_W);
    assert.strictEqual(clampChartWidth(5000), MAX_CHART_W);
  });

  it('falls back to the default for nothing usable', () => {
    assert.strictEqual(clampChartWidth(0), DEFAULT_CHART_W);
    assert.strictEqual(clampChartWidth(-3), DEFAULT_CHART_W);
    assert.strictEqual(clampChartWidth(Number.NaN), DEFAULT_CHART_W);
  });
});

describe('fitName', () => {
  it('leaves a name that fits', () => {
    assert.strictEqual(fitName('Cooking', 120), 'Cooking');
  });

  it('cuts a long name and says so', () => {
    const out = fitName('AskHistoriansButLonger', 72);
    assert.ok(out.endsWith('…'));
    assert.ok(out.length <= Math.floor(72 / 7.2));
  });

  it('never returns an empty string', () => {
    assert.strictEqual(fitName('Cooking', 3), '…');
  });
});

describe('namesFitOneLine', () => {
  it('is true for short pairs and false for long ones at a narrow width', () => {
    assert.strictEqual(namesFitOneLine('Cats', 'Dogs', 242), true);
    assert.strictEqual(namesFitOneLine('NoStupidQuestions', 'explainlikeimfive', 242), false);
  });
});

describe('noteLines', () => {
  it('joins the parts when they fit', () => {
    assert.deepStrictEqual(noteLines(['crowd 56%', 'you 59%', 'off by 3'], 300), ['crowd 56% · you 59% · off by 3']);
  });

  it('puts the first part on its own line, and the rest together, when that fits', () => {
    assert.deepStrictEqual(
      noteLines(['crowd 56% (early read)', 'you 59%', 'off by 3'], 242),
      ['crowd 56% (early read)', 'you 59% · off by 3']
    );
  });

  it('keeps the parts apart when nothing else fits', () => {
    const parts = ['crowd 56% (early read)', 'you 59%', 'off by 3'];
    assert.deepStrictEqual(noteLines(parts, 120), parts);
  });
});

// Every character is 6 px wide, bold or not, so the sums below are easy to check.
const six: Measure = (text) => text.length * 6;

describe('fitName with a measure', () => {
  it('cuts to the measured width, not an estimate', () => {
    assert.strictEqual(fitName('explainlikeimfive', 102, six), 'explainlikeimfive');
    assert.strictEqual(fitName('explainlikeimfive', 60, six), 'explainli…');
  });
});

describe('fitPair', () => {
  it('leaves both names when together they fit', () => {
    assert.deepStrictEqual(fitPair('AskHistorians', 'explainlikeimfive', 212, six), ['AskHistorians', 'explainlikeimfive']);
  });

  it('gives a short name what it needs and the rest to the long one', () => {
    const [a, b] = fitPair('cats', 'explainlikeimfive', 100, six);
    assert.strictEqual(a, 'cats');
    assert.ok(b.endsWith('…'));
    assert.ok(six(a, true) + six(b, true) <= 100 - 12);
  });

  it('splits the room when both are long', () => {
    const [a, b] = fitPair('NoStupidQuestions', 'explainlikeimfive', 140, six);
    assert.ok(a.endsWith('…') && b.endsWith('…'));
    assert.ok(six(a, true) + six(b, true) <= 140 - 12);
  });
});
