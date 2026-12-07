/** Price axis (linear/log), bar ↔ time mapping, candle merging, price formatting. */
import { describe, it, expect } from 'vitest';
import { safeRange, padRange, zoomRange, panRange, priceScale, priceTicks } from '../src/ui/canvas/priceScale';
import { barAt, indexOfTime, timeOfIndex, mergeBars } from '../src/engines/timeIndex';
import { fmtPx } from '../src/core/format';

describe('price axis', () => {
  it('a padded log range never reaches zero, where a linear margin would', () => {
    const r = padRange({ lo: 3000, hi: 126_000 }, true);
    expect(r.lo).toBeGreaterThan(0);
    expect(r.lo).toBeLessThan(3000);
    expect(r.hi).toBeGreaterThan(126_000);
    expect(padRange({ lo: 3000, hi: 126_000 }, false).lo).toBeLessThan(0); // the old bug: log of this is NaN
    expect(r.lo * r.hi).toBeCloseTo(3000 * 126_000, 0); // centred on the ratio
  });

  it('price ↔ pixel is exact both ways and spans the panel; on a log scale equal ratios are equal distances', () => {
    for (const log of [false, true]) {
      const s = priceScale({ lo: 100, hi: 400 }, 600, log);
      expect(s.Y(100)).toBeCloseTo(600, 9);
      expect(s.Y(400)).toBeCloseTo(0, 9);
      for (const y of [0, 17, 300, 599]) expect(s.Y(s.P(y))).toBeCloseTo(y, 9);
      expect(s.Y(200)).toBeCloseTo(log ? 300 : 400, 9);
    }
  });

  it('zooming keeps the centre; panning keeps the height (the ratio on a log scale)', () => {
    expect(zoomRange({ lo: 100, hi: 200 }, 2, false)).toEqual({ lo: 50, hi: 250 });
    const z = zoomRange({ lo: 100, hi: 400 }, 2, true);
    expect([z.lo, z.hi].map((x) => +x.toFixed(6))).toEqual([50, 800]);
    expect(panRange({ lo: 100, hi: 200 }, 0.5, false)).toEqual({ lo: 150, hi: 250 });
    const p = panRange({ lo: 100, hi: 400 }, -10, true);
    expect(p.lo).toBeGreaterThan(0);
    expect(p.hi / p.lo).toBeCloseTo(4, 9);
  });

  it('unusable ranges become usable', () => {
    for (const r of [{ lo: 5, hi: 5 }, { lo: 0, hi: 0 }, { lo: -3, hi: 10 }, { lo: -9, hi: -3 }]) {
      const s = safeRange(r, true);
      expect(s.lo).toBeGreaterThan(0);
      expect(s.hi).toBeGreaterThan(s.lo);
    }
    expect(safeRange({ lo: 5, hi: 5 }, false)).toEqual({ lo: 4.995, hi: 5.005 });
  });

  it('log grid lines are 1-2-5 per decade on a wide range, ordinary steps on a narrow one', () => {
    expect(priceTicks({ lo: 3000, hi: 126_000 }, 6, true).ticks).toEqual([5000, 10_000, 20_000, 50_000, 100_000]);
    expect(priceTicks({ lo: 0.004, hi: 0.06 }, 6, true).ticks).toEqual([0.005, 0.01, 0.02, 0.05]);
    const n = priceTicks({ lo: 100, hi: 110 }, 5, true).ticks;
    expect(n[1] - n[0]).toBeCloseTo(n[2] - n[1], 9);
  });
});

describe('bars and time', () => {
  // unevenly spaced, as Renko bars are
  const bars = [0, 10, 12, 100].map((t) => ({ t: 1000 + t }));

  it('finds the containing bar', () => {
    expect([0, 1000, 1009, 1010, 1099, 1100, 9999].map((t) => barAt(bars, t))).toEqual([0, 0, 0, 1, 2, 3, 3]);
    expect(barAt([], 5)).toBe(0);
  });

  it('position and time are inverse inside, before and after the bars', () => {
    expect(indexOfTime(bars, 1005, 10)).toBe(0.5);
    expect(indexOfTime(bars, 1056, 10)).toBe(2.5);
    for (const i of [-3, -0.25, 0, 0.5, 1, 2.75, 3, 4.5, 40]) expect(indexOfTime(bars, timeOfIndex(bars, i, 10), 10)).toBeCloseTo(i, 9);
    expect(timeOfIndex([], 2, 10)).toBeNaN();
  });

  it('candles fetched after a gap are inserted, the forming one replaced', () => {
    const m = mergeBars([{ t: 1, c: 1 }, { t: 2, c: 2 }, { t: 6, c: 6 }], [{ t: 2, c: 22 }, { t: 3, c: 3 }, { t: 4, c: 4 }, { t: 5, c: 5 }]);
    expect(m.map((b) => [b.t, b.c])).toEqual([[1, 1], [2, 22], [3, 3], [4, 4], [5, 5], [6, 6]]);
    const have = [{ t: 1 }];
    expect(mergeBars(have, [])).toBe(have);
  });
});

describe('price format', () => {
  it('keeps cheap coins readable and never uses exponents', () => {
    expect(fmtPx(97_123.456)).toBe('97123.46');
    expect(fmtPx(3.14159)).toBe('3.1416');
    expect(fmtPx(0.00001234)).toBe('0.000012340');
    expect(fmtPx(0.0000000001)).not.toMatch(/e/);
    expect(fmtPx(0)).toBe('0.00');
    expect(fmtPx(NaN)).toBe('—');
  });
});
