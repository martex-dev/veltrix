import { describe, it, expect } from 'vitest';
import { FootprintEngine } from '../src/engines/footprint';
import { cellFill, barColorCtx, diagDiff, COLOR_METHODS, type ColorCtx } from '../src/ui/canvas/fpColors';

function bar() {
  const f = new FootprintEngine({ spec: { type: 'time', value: 1e12 }, tick: 1, group: 1 });
  // row 100: bid 4 / ask 1 ; row 101: bid 1 / ask 6 ; row 102: bid 0 / ask 2
  [
    [100, 4, -1],
    [100, 1, 1],
    [101, 1, -1],
    [101, 6, 1],
    [102, 2, 1],
  ].forEach(([p, s, sd], i) => f.onTrade(i, p, s, sd));
  return f.bars[0];
}
const alpha = (c: string | null) => (c ? +c.slice(c.lastIndexOf(',') + 1, -1) : 0);

describe('footprint colouring methods (Sierra names)', () => {
  const b = bar();
  const cx: ColorCtx = { maxLv: 7, maxD: 5, maxT: 2, maxSide: 6, thr: 0 };
  const bx = barColorCtx(b, 1);

  it('covers the 20 Sierra method names plus delta and none, and every method renders every cell', () => {
    expect(COLOR_METHODS.filter((m) => m.sierra)).toHaveLength(20);
    for (const m of COLOR_METHODS) for (const [r, l] of b.levels) expect(() => cellFill(m.id, l, r, b, 1, cx, bx)).not.toThrow();
  });

  it('diagonal difference picks the larger side with its sign', () => {
    // row 101: ask 6 − bid@100 4 = +2 ; bid 1 − ask@102 2 = −1 → +2
    expect(diagDiff(b, 101, b.levels.get(101)!, 1)).toBe(2);
    // row 100: ask 1 − bid@99 0 = 1 ; bid 4 − ask@101 6 = −2 → +1 (up side larger)
    expect(diagDiff(b, 100, b.levels.get(100)!, 1)).toBe(1);
    expect(bx.maxDiag).toBe(2);
    expect(bx.maxDom).toBe(6);
  });

  it('percentage methods scale with their ratio; balanced cells are faint', () => {
    const l101 = b.levels.get(101)!,
      l100 = b.levels.get(100)!;
    const a101 = alpha(cellFill('askbidpct', l101, 101, b, 1, cx, bx) as string);
    const a100 = alpha(cellFill('askbidpct', l100, 100, b, 1, cx, bx) as string);
    expect(a101).toBeGreaterThan(a100); // 6/7 ask vs 4/5 bid share → 0.71 vs 0.6 of the range
  });

  it('actual methods saturate at the threshold and auto-scale when the threshold is 0', () => {
    const l = b.levels.get(101)!; // tot 7
    const full = alpha(cellFill('volact', l, 101, b, 1, { ...cx, thr: 7 }, bx) as string);
    const half = alpha(cellFill('volact', l, 101, b, 1, { ...cx, thr: 14 }, bx) as string);
    const over = alpha(cellFill('volact', l, 101, b, 1, { ...cx, thr: 1 }, bx) as string);
    expect(full).toBeCloseTo(0.36, 5);
    expect(over).toBeCloseTo(full, 5);
    expect(half).toBeCloseTo(0.04 + 0.5 * 0.32, 5);
    expect(alpha(cellFill('volact', l, 101, b, 1, cx, bx) as string)).toBeCloseTo(full, 5); // auto = maxLv 7
  });

  it('separate methods colour the bid and ask halves independently', () => {
    const f = cellFill('seppct', b.levels.get(100)!, 100, b, 1, cx, bx) as { bid: string; ask: string };
    expect(typeof f).toBe('object');
    expect(alpha(f.bid)).toBeGreaterThan(alpha(f.ask)); // 4 bid vs 1 ask
    const sd = cellFill('sepdiagpct', b.levels.get(101)!, 101, b, 1, cx, bx) as { bid: string; ask: string };
    // ask 6 vs bid@100 4 → 0.6 ; bid 1 vs ask@102 2 → 0.33
    expect(alpha(sd.ask)).toBeCloseTo(0.04 + 0.6 * 0.55, 5);
    expect(alpha(sd.bid)).toBeCloseTo(0.04 + (1 / 3) * 0.55, 5);
  });
});
