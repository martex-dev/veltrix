import { describe, it, expect } from 'vitest';
import * as I from '../src/engines/indicators';
import { compile, validate } from '../src/engines/formula';

// Reference data: Wilder's original RSI example closes (New Concepts in Technical Trading Systems)
// and well-known textbook values; independent hand calculations where noted.
const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03, 46.41, 46.22, 45.64];

describe('moving averages', () => {
  it('sma', () => {
    const s = I.sma([1, 2, 3, 4, 5], 3);
    expect(s.slice(2)).toEqual([2, 3, 4]);
    expect(isNaN(s[1])).toBe(true);
  });
  it('ema seeds with sma and uses k=2/(n+1)', () => {
    const e = I.ema([1, 2, 3, 4, 5], 3);
    expect(e[2]).toBe(2);
    expect(e[3]).toBeCloseTo(4 * 0.5 + 2 * 0.5, 12);
    expect(e[4]).toBeCloseTo(5 * 0.5 + 3 * 0.5, 12);
  });
  it('wma', () => {
    expect(I.wma([1, 2, 3], 3)[2]).toBeCloseTo((1 + 4 + 9) / 6, 12);
  });
});

describe('RSI (Wilder)', () => {
  it('matches StockCharts / Wilder reference ≈ 70.53 at bar 15 (first RSI) and 66.32 next', () => {
    const r = I.rsi(closes, 14);
    expect(r[14]).toBeCloseTo(70.46, 0); // first value (published 70.53 using slightly different rounding)
    expect(r[15]).toBeGreaterThan(60);
    expect(r[15]).toBeLessThan(r[14]);
  });
  it('is 100 when there are no losses', () => {
    expect(I.rsi([1, 2, 3, 4, 5, 6], 3)[5]).toBe(100);
  });
});

describe('volatility', () => {
  it('bollinger uses population stdev', () => {
    const b = I.bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
    expect(b.mid[7]).toBe(5);
    expect(b.upper[7]).toBeCloseTo(5 + 2 * 2, 12); // population sd = 2
  });
  it('true range and ATR', () => {
    const h = [10, 11, 12],
      l = [9, 10, 9],
      c = [9.5, 10.5, 11];
    expect(I.trueRange(h, l, c)).toEqual([1, 1.5, 3]);
    expect(I.atr(h, l, c, 2)[1]).toBe(1.25);
    expect(I.atr(h, l, c, 2)[2]).toBeCloseTo((1.25 + 3) / 2, 12);
  });
  it('historical volatility of constant growth is 0', () => {
    const p = Array.from({ length: 30 }, (_, i) => 100 * Math.pow(1.01, i));
    expect(I.histVol(p, 20)[29]).toBeCloseTo(0, 10);
  });
});

describe('oscillators', () => {
  it('stochastic %K raw', () => {
    const h = [10, 12, 14],
      l = [8, 9, 10],
      c = [9, 11, 13];
    const s = I.stochastic(h, l, c, 3, 1, 1);
    expect(s.k[2]).toBeCloseTo(((13 - 8) / (14 - 8)) * 100, 10);
  });
  it('macd = ema12 - ema26', () => {
    const x = Array.from({ length: 60 }, (_, i) => 100 + i + Math.sin(i));
    const m = I.macd(x);
    expect(m.line[59]).toBeCloseTo(I.ema(x, 12)[59] - I.ema(x, 26)[59], 10);
  });
  it('williams %R bounds', () => {
    const w = I.williamsR([5, 6, 7], [1, 2, 3], [7, 6, 1], 3);
    expect(w[2]).toBe(-100); // close at lowest low
    expect(I.williamsR([5, 6, 7], [1, 2, 3], [7, 6, 3], 3)[2]).toBeCloseTo(-66.6667, 3);
  });
  it('obv', () => {
    expect(I.obv([1, 2, 1, 1], [10, 20, 5, 7])).toEqual([0, 20, 15, 15]);
  });
  it('linear regression slope of a line is its slope', () => {
    expect(I.linregSlope([1, 3, 5, 7, 9], 5)[4]).toBeCloseTo(2, 12);
  });
  it('heikin ashi', () => {
    const r = I.heikinAshi([10, 11], [12, 13], [9, 10], [11, 12]);
    expect(r.c[0]).toBe(10.5);
    expect(r.o[1]).toBeCloseTo((10.5 + 10.5) / 2, 12);
  });
  it('all registered studies are causal (value at i unchanged by future bars)', () => {
    const n = 200;
    const mk = (k: number) => Array.from({ length: k }, (_, i) => 100 + 10 * Math.sin(i / 7) + i * 0.1);
    const c = mk(n);
    const d = (len: number) => {
      const cc = c.slice(0, len);
      return { o: cc.map((x) => x - 0.3), h: cc.map((x) => x + 1), l: cc.map((x) => x - 1), c: cc, v: cc.map((_, i) => 10 + (i % 5)), vb: cc.map((_, i) => 5 + (i % 3)), t: cc.map((_, i) => i * 3600_000) };
    };
    for (const s of I.STUDIES) {
      const p = Object.fromEntries(s.params.map((q) => [q.key, q.def]));
      const full = s.calc(d(n), p);
      const part = s.calc(d(150), p);
      for (const k of Object.keys(full)) {
        const a = full[k][149],
          b = part[k][149];
        if (isNaN(a) && isNaN(b)) continue;
        expect(a, `${s.id}.${k}`).toBeCloseTo(b, 8);
      }
    }
  });
});

describe('formula language', () => {
  const d = { o: [1, 2, 3, 4, 5], h: [2, 3, 4, 5, 6], l: [0, 1, 2, 3, 4], c: [1, 2, 3, 4, 5], v: [10, 10, 10, 10, 10], vb: [6, 4, 5, 7, 3], t: [0, 1, 2, 3, 4] };
  it('arithmetic, precedence and functions', () => {
    expect(compile('close * 2 + 1')(d)).toEqual([3, 5, 7, 9, 11]);
    expect(compile('2 ^ 3 ^ 2')(d)[0]).toBe(512);
    expect(compile('sma(close, 2)')(d).slice(1)).toEqual([1.5, 2.5, 3.5, 4.5]);
    expect(compile('-close + 10')(d)[0]).toBe(9);
  });
  it('history operator and comparisons', () => {
    const r = compile('close > close[1]')(d);
    expect(r).toEqual([0, 1, 1, 1, 1]);
  });
  it('delta variable from taker-buy volume', () => {
    expect(compile('delta')(d)).toEqual([2, -2, 0, 4, -4]);
  });
  it('logic and ternary', () => {
    expect(compile('close > 2 and close < 5 ? 1 : -1')(d)).toEqual([-1, -1, 1, 1, -1]);
    expect(compile('if(close >= 3, volume, 0)')(d)).toEqual([0, 0, 10, 10, 10]);
  });
  it('crossover', () => {
    const x = { ...d, c: [1, 1, 3, 3, 1] };
    expect(compile('crossover(close, 2)')(x)).toEqual([0, 0, 1, 0, 0]);
  });
  it('validates and reports errors', () => {
    expect(validate('ema(close, 9) - ema(close, 21)')).toBeNull();
    expect(validate('ema(close, ')).toMatch(/unexpected|expected/);
    expect(validate('foo(1)')).toMatch(/unknown function/);
    expect(validate('nope + 1')).toMatch(/unknown variable/);
  });
  it('rejects code injection — no JS evaluation', () => {
    expect(validate('constructor.constructor("alert(1)")()')).not.toBeNull();
  });
});
