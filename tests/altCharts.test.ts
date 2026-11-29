import { describe, it, expect } from 'vitest';
import { pointFigure, kagi, lineBreak } from '../src/engines/altCharts';
import type { Candle } from '../src/core/types';

/** candles from closes (h = l = c unless given) */
const C = (rows: (number | [number, number, number])[]): Candle[] =>
  rows.map((r, i) => (typeof r === 'number' ? { t: i, o: r, h: r, l: r, c: r, v: 1 } : { t: i, o: r[2], h: r[0], l: r[1], c: r[2], v: 1 }));

describe('Point & Figure (high/low, box grid)', () => {
  it('builds X and O columns with a 3-box reversal', () => {
    // box 1: start level 100; rises to 104.6 (X 100..104), dips to 102.5 (not a 3-box reversal from 104),
    // falls to 100.9 → reversal (≤ 101): O column from 103 down to 101; then a new low 99.2 → O to 100 (ceil)
    const cols = pointFigure(C([100, [104.6, 100, 104], [104, 102.5, 103], [103, 100.9, 101], [101, 99.2, 99.5]]), 1, 3);
    expect(cols.map((c) => [c.dir, c.l, c.h, c.boxes])).toEqual([
      [1, 100, 104, 5],
      [-1, 100, 103, 4],
    ]);
    expect(cols[1].o).toBe(103);
    expect(cols[1].c).toBe(100);
    expect(cols[0].v + cols[1].v).toBe(5);
  });
  it('reverses back to X only after the reversal distance', () => {
    const cols = pointFigure(C([100, [100, 95, 95], [97.5, 96, 97], [98.2, 97, 98]]), 1, 3);
    // O column 100→95; high 97.5 is < 95+3 → no reversal; high 98.2 ≥ 98 → X from 96 to 98
    expect(cols.map((c) => [c.dir, c.l, c.h])).toEqual([
      [-1, 95, 100],
      [1, 96, 98],
    ]);
  });
});

describe('Kagi', () => {
  it('reverses after the reversal amount and switches yang/yin at shoulders and waists', () => {
    // rev 2: up 100→105, down to 101 (waist), up to 104 (below shoulder 105: stays… ), down to 100 (below waist 101 → yin), up to 106 (above shoulder 104 → yang)
    const lines = kagi(C([100, 103, 105, 104, 101, 102, 104, 102, 100, 103, 106]), 2);
    expect(lines.map((l) => [l.dir, l.o, l.c])).toEqual([
      [1, 100, 105],
      [-1, 105, 101],
      [1, 101, 104],
      [-1, 104, 100],
      [1, 100, 106],
    ]);
    expect(lines.map((l) => l.yangEnd)).toEqual([true, true, true, false, true]);
    expect(lines[3].flipAt).toBe(101); // fell through the previous waist
    expect(lines[4].flipAt).toBe(104); // rose through the previous shoulder
    expect(Number.isNaN(lines[2].flipAt)).toBe(true);
  });
});

describe('Three-line break', () => {
  it('needs the extreme of the last 3 lines to reverse', () => {
    const lines = lineBreak(C([100, 101, 102, 103, 102.5, 100.5, 99.9, 104]), 3);
    // up 100→101, 101→102, 102→103; 102.5 and 100.5 do not break the low of the last 3 lines (100);
    // 99.9 does → down line from 102 (start of last line) to 99.9; 104 > high of last 3 (103) → up from 102 to 104
    expect(lines.map((l) => [l.o, l.c])).toEqual([
      [100, 101],
      [101, 102],
      [102, 103],
      [102, 99.9],
      [102, 104],
    ]);
  });
  it('a 1-line break reverses on any close beyond the last line', () => {
    expect(lineBreak(C([100, 101, 100.5]), 1)).toHaveLength(1); // 100.5 does not break the last line's low (100)
    const lines = lineBreak(C([100, 101, 99.5]), 1);
    expect(lines.map((l) => [l.o, l.c])).toEqual([
      [100, 101],
      [100, 99.5],
    ]);
  });
});
