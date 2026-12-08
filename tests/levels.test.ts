import { describe, expect, it } from 'vitest';
import { candleProfile, confluence, initialBalance, periodStart, priceGaps, priorLevels, swingLevels, type Level } from '../src/engines/levels';
import type { Candle } from '../src/core/types';

const D = 86_400_000;
const mon = Date.UTC(2026, 10, 30); // Monday 30 November 2026
const candle = (t: number, o: number, h: number, l: number, c: number, v = 1, vb = v / 2): Candle => ({ t, o, h, l, c, v, vb, tc: t + 899_999, trades: 1 });

describe('periods', () => {
  it('weeks start on Monday, all in UTC', () => {
    expect(periodStart(mon + 5 * D + 999, 'week')).toBe(mon);
    expect(periodStart(mon - 1, 'week')).toBe(mon - 7 * D);
    expect(periodStart(mon + D, 'month')).toBe(Date.UTC(2026, 11, 1));
    expect(periodStart(mon + 1234, 'day')).toBe(mon);
  });
});

describe('levels of the prior day', () => {
  const cs = [candle(mon, 100, 110, 95, 105, 10), candle(mon + D / 2, 105, 108, 90, 92, 30), candle(mon + D, 93, 94, 93, 94, 5)];
  const at = (ls: Level[]) => Object.fromEntries(ls.map((l) => [l.label, l.price]));
  it('high, low, open, close, middle, VWAP and the running open', () => {
    const r = at(priorLevels(cs, 'day', mon + D + 1, ['hl', 'oc', 'avg', 'vwap']));
    expect(r).toMatchObject({ 'PD high': 110, 'PD low': 90, 'PD open': 100, 'PD close': 92, 'PD mid': 100, 'D open': 93 });
    expect(r['PD VWAP']).toBeCloseTo((((110 + 95 + 105) / 3) * 10 + ((108 + 90 + 92) / 3) * 30) / 40);
  });
  it('POC and value area lie inside the range, in order', () => {
    const r = at(priorLevels(cs, 'day', mon + D + 1, ['va']));
    expect(r['PD VAL']).toBeLessThanOrEqual(r['PD POC']);
    expect(r['PD POC']).toBeLessThanOrEqual(r['PD VAH']);
    expect(r['PD VAL']).toBeGreaterThanOrEqual(90);
    expect(r['PD VAH']).toBeLessThanOrEqual(110);
  });
  it('gives nothing for a day the candles only cover in part', () => {
    expect(priorLevels(cs.slice(1), 'day', mon + D + 1).map((l) => l.label)).toEqual(['D open']);
    expect(priorLevels(cs, 'week', mon + D + 1).map((l) => l.label)).toEqual(['W open']);
  });
  it('spreads volume and buy volume over the range', () => {
    const p = candleProfile([candle(0, 1, 3.5, 0.5, 2, 8, 6)], 1);
    expect([...p.rows.keys()].sort()).toEqual([0, 1, 2, 3]);
    expect(p.rows.get(2)).toEqual({ row: 2, vol: 2, buy: 1.5, sell: 0.5 });
  });
});

describe('initial balance', () => {
  const cs = [candle(mon, 100, 104, 99, 101), candle(mon + 1_800_000, 101, 106, 100, 102), candle(mon + 3_600_000, 102, 130, 80, 90)];
  it('range of the first hour with extensions', () => {
    const r = Object.fromEntries(initialBalance(cs, mon + 2 * 3_600_000).map((l) => [l.label, l.price]));
    expect(r).toEqual({ 'IB high': 106, 'IB low': 99, 'IB mid': 102.5, 'IB +50%': 109.5, 'IB −50%': 95.5, 'IB +100%': 113, 'IB −100%': 92 });
  });
  it('not before the hour is over', () => expect(initialBalance(cs, mon + 3_599_999)).toEqual([]));
});

describe('swings', () => {
  const pv = [
    { i: 0, p: 100, dir: -1 as const, ci: 2 },
    { i: 5, p: 200, dir: 1 as const, ci: 7 },
    { i: 9, p: 150, dir: -1 as const, ci: NaN },
  ];
  it('retraces the last finished leg and ignores the unconfirmed swing', () => {
    const r = swingLevels(pv);
    expect(r.filter((l) => l.kind === 'swing').map((l) => l.price)).toEqual([100, 200]);
    const fib = r.filter((l) => l.kind === 'fib');
    expect(fib.map((l) => l.label)).toEqual(['38.2%', '50%', '61.8%', '75%']);
    fib.forEach((l, i) => expect(l.price).toBeCloseTo([161.8, 150, 138.2, 125][i]));
  });
});

describe('confluence', () => {
  const L = (...p: number[]): Level[] => p.map((price) => ({ price, label: String(price), group: 'day', kind: 'hl' }));
  it('finds the fullest group first; a level counts once', () => {
    const z = confluence(L(100, 100.5, 101, 101.4, 110, 110.2, 200), 1, 2);
    expect(z.map((q) => q.levels.map((l) => l.price))).toEqual([[100.5, 101, 101.4], [110, 110.2]]);
  });
  it('takes the tighter group on a tie, and honours the minimum', () => {
    expect(confluence(L(1, 1.9, 5, 5.1), 1, 2)[0].lo).toBe(5);
    expect(confluence(L(1, 1.1, 5, 5.1), 1, 3)).toEqual([]);
    expect(confluence([], 1, 2)).toEqual([]);
  });
});

describe('price gaps', () => {
  it('open against the previous close, until price trades back through it', () => {
    const b = { o: [100, 103, 104, 101], h: [101, 105, 105, 102], l: [99, 102, 103, 99], c: [100, 104, 104, 100] };
    expect(priceGaps(b, 0.01)).toEqual([
      { i: 1, lo: 100, hi: 103, dir: 1, end: 3 },
      { i: 3, lo: 101, hi: 104, dir: -1, end: -1 },
    ]);
    expect(priceGaps(b, 0.005, true).map((g) => [g.i, g.lo, g.hi])).toEqual([[1, 101, 102], [3, 102, 103]]);
  });
  it('a gap its own bar fills is already closed', () => expect(priceGaps({ o: [100, 103], h: [100, 104], l: [100, 99], c: [100, 103] }, 0.01)[0].end).toBe(1));
});
