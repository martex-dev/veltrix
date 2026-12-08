import { describe, it, expect } from 'vitest';
import { STUDIES, STUDY_BY_ID } from '../src/engines/studies';
import * as L from '../src/engines/studyLib';
import { ema, sma, rma } from '../src/engines/indicators';
import { compile, validate } from '../src/engines/formula';
import { candlePatterns, elliott, fairValueGaps, harmonics, swings, type Pivot } from '../src/engines/patterns';
import { scan, SCAN_PRESETS, studyRating } from '../src/engines/scan';
import { rng } from '../src/quant/stats';
import type { Candle } from '../src/core/types';

/** random walk candles on a 15-minute grid starting at midnight UTC */
function candles(n: number, seed = 7, step = 900_000, t0 = Date.UTC(2026, 0, 5)): Candle[] {
  const r = rng(seed);
  let p = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    p = Math.max(1, p * (1 + (r() - 0.5) * 0.02));
    const h = Math.max(o, p) * (1 + r() * 0.004),
      l = Math.min(o, p) * (1 - r() * 0.004);
    const v = 50 + r() * 100;
    return { t: t0 + i * step, o, h, l, c: p, v, vb: v * r() };
  });
}
const ser = (b: Candle[]) => ({ o: b.map((x) => x.o), h: b.map((x) => x.h), l: b.map((x) => x.l), c: b.map((x) => x.c), v: b.map((x) => x.v), vb: b.map((x) => x.vb ?? NaN), t: b.map((x) => x.t) });
const defaults = (id: string) => Object.fromEntries(STUDY_BY_ID.get(id)!.params.map((q) => [q.key, q.def]));

describe('every study', () => {
  const bars = candles(1800);
  const d = ser(bars);
  it('ids are unique and usable in formulas', () => {
    expect(new Set(STUDIES.map((s) => s.id)).size).toBe(STUDIES.length);
    for (const s of STUDIES) expect(s.id, s.id).toMatch(/^[a-z][a-z0-9_]*$/);
  });
  it('returns one value per bar, some finite, none infinite', () => {
    for (const s of STUDIES) {
      const r = s.calc(d, defaults(s.id));
      let finite = 0;
      for (const [k, v] of Object.entries(r)) {
        expect(v.length, `${s.id}.${k}`).toBe(1800);
        expect(v.some((x) => x === Infinity || x === -Infinity), `${s.id}.${k} infinite`).toBe(false);
        finite += v.filter((x) => isFinite(x)).length;
      }
      expect(finite, s.id).toBeGreaterThan(0);
    }
  });
  it('uses no future data: values do not change when later bars are added', () => {
    const cut = ser(bars.slice(0, 1600));
    for (const s of STUDIES) {
      if (s.name.includes('repaints')) continue;
      const a = s.calc(d, defaults(s.id)),
        b = s.calc(cut, defaults(s.id));
      for (const k of Object.keys(b))
        for (let i = 0; i < 1599; i++) // the last bar of the cut is "still forming"
          if (!(Object.is(a[k][i], b[k][i]) || Math.abs(a[k][i] - b[k][i]) <= 1e-9 * Math.max(1, Math.abs(a[k][i])))) throw new Error(`${s.id}.${k} differs at bar ${i}: ${a[k][i]} vs ${b[k][i]}`);
    }
  });
  it('survives short, flat and volume-free data', () => {
    const flat = ser(Array.from({ length: 80 }, (_, i) => ({ t: i * 60_000, o: 5, h: 5, l: 5, c: 5, v: 0, vb: 0 })));
    const short = ser(candles(3));
    const none = ser([]);
    for (const s of STUDIES)
      for (const x of [flat, short, none]) {
        const r = s.calc(x, defaults(s.id));
        for (const [k, v] of Object.entries(r)) {
          expect(v.length, `${s.id}.${k}`).toBe(x.c.length);
          expect(v.some((q) => q === Infinity || q === -Infinity), `${s.id}.${k} infinite`).toBe(false);
        }
      }
  });
});

describe('study formulas against hand calculations', () => {
  const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);
  it('efficiency ratio and KAMA', () => {
    expect(L.efficiency([1, 2, 3, 4, 5], 4)[4]).toBe(1);
    close(L.efficiency([1, 2, 1, 2, 3], 4)[4], 2 / 4);
    // a straight line: ER 1, smoothing constant (2/3)²
    close(L.kama([1, 2, 3, 4], 2)[2], 2 + (4 / 9) * (3 - 2));
  });
  it('linear regression end point, standard error and R²', () => {
    const line = L.linreg([3, 5, 7, 9], 4);
    close(line.value[3], 9);
    close(line.r2[3], 1);
    const r = L.linreg([1, 2, 2, 5], 4); // slope 1.2, intercept 0.7: fitted 0.7 1.9 3.1 4.3
    close(r.value[3], 4.3);
    close(r.se[3], Math.sqrt((0.09 + 0.01 + 1.21 + 0.49) / 2));
    close(r.r2[3], 1 - 1.8 / 9);
  });
  it('triangular, sine-weighted and Gaussian averages', () => {
    close(L.trima([1, 2, 3, 4, 5], 5)[4], (1 + 2 * 2 + 3 * 3 + 4 * 2 + 5) / 9);
    close(L.sineWma([1, 2, 4], 3)[2], (Math.SQRT1_2 + 2 + 4 * Math.SQRT1_2) / (1 + 2 * Math.SQRT1_2));
    close(L.alma([4, 4, 4, 4], 3)[3], 4);
  });
  it('Chande momentum, Choppiness, VHF', () => {
    close(L.cmo([1, 3, 2, 4], 3)[3], (100 * (4 - 1)) / 5);
    const up = [1, 2, 3, 4, 5];
    close(L.vhf(up, 4)[4], 3 / 4);
    // unbroken trend of equal bars without gaps: ΣTR = range → 0
    close(L.choppiness([2, 3, 4, 5], [1, 2, 3, 4], [2, 3, 4, 5], 4)[3], 0);
  });
  it('ultimate oscillator is 100 when every close is its true high', () => {
    const c = Array.from({ length: 40 }, (_, i) => 10 + i);
    close(L.ultimate(c, c.map((x) => x - 1), c)[39], 100);
  });
  it('TSI of a steady rise is 100 and of a steady fall −100', () => {
    const c = Array.from({ length: 80 }, (_, i) => 100 + i);
    close(L.tsi(c).tsi[79], 100);
    close(L.tsi([...c].reverse()).tsi[79], -100);
  });
  it('accumulation/distribution, NVI/PVI, Twiggs', () => {
    const d: any = { o: [1, 1], h: [10, 12], l: [0, 2], c: [10, 7], v: [100, 50], vb: [0, 0], t: [0, 1] };
    expect(L.accDist(d)).toEqual([100, 100]); // second bar closes mid-range
    expect(L.volIndex([10, 11, 12.1], [5, 4, 6], false)).toEqual([1000, 1100, 1100]);
    close(L.volIndex([10, 11, 12.1], [5, 4, 6], true)[2], 1100);
  });
  it('KDJ, Laguerre RSI, Spearman, Omega, drawdown', () => {
    const up = Array.from({ length: 12 }, (_, i) => i + 1);
    const k = L.kdj({ h: up, l: up, c: up } as any, 3);
    close(k.k[2], (2 * 50 + 100) / 3);
    close(k.j[2], 3 * k.k[2] - 2 * k.d[2]);
    expect(L.laguerreRsi(up)[11]).toBe(100);
    close(L.spearman([1, 2, 3, 4, 5], 5)[4], 100);
    close(L.spearman([5, 4, 3, 2, 1], 5)[4], -100);
    close(L.spearman([1, 2, 2, 3], 4)[3], (100 * 4.5) / Math.sqrt(5 * 4.5)); // tied ranks averaged
    close(L.rollingOmega([100, 110, 104.5], 2)[2], 0.1 / 0.05);
    close(L.rollingMaxDd([10, 12, 9, 11], 4)[3], -25);
  });
  it('squeeze: on while the Bollinger Bands lie inside the Keltner Channel', () => {
    const b = candles(120, 3).map((x, i) => (i > 60 ? { ...x, o: 100, c: 100 + (i % 2) * 0.01, h: 101, l: 99 } : x));
    const s = L.squeeze(ser(b));
    expect(s.on[119]).toBe(1);
  });
  it('random walk index exceeds 1 in a clean trend only on the trend side', () => {
    const c = Array.from({ length: 30 }, (_, i) => 100 + 2 * i);
    const r = L.randomWalk({ h: c.map((x) => x + 1), l: c.map((x) => x - 1), c } as any, 14);
    expect(r.high[29]).toBeGreaterThan(1);
    expect(r.low[29]).toBeLessThan(1);
  });
  it('Weis wave accumulates volume until the close reverses', () => {
    expect(L.weisWave([100, 101, 102, 100, 99, 101], [1, 1, 1, 1, 1, 1], 1)).toEqual([1, 2, 3, -1, -2, 1]);
  });
});

describe('levels', () => {
  const H = 3_600_000;
  const t0 = Date.UTC(2026, 0, 5); // a Monday
  // day 1: 100–110 closing 105; day 2: opens 105
  const bar = (k: number, o: number, h: number, l: number, c: number) => ({ t: t0 + k * 6 * H, o, h, l, c, v: 1, vb: 0.5 });
  const b = [bar(0, 102, 110, 101, 104), bar(1, 104, 106, 100, 103), bar(2, 103, 105, 102, 104), bar(3, 104, 107, 103, 105), bar(4, 105, 108, 104, 107), bar(5, 107, 112, 106, 111)];
  it('week starts on Monday, month on the 1st', () => {
    expect(L.periodStart(Date.UTC(2026, 0, 11, 23), 'week')).toBe(t0);
    expect(L.periodStart(Date.UTC(2026, 0, 12), 'week')).toBe(t0 + 7 * 24 * H);
    expect(L.periodStart(Date.UTC(2026, 1, 20), 'month')).toBe(Date.UTC(2026, 1, 1));
  });
  it('previous high / low / close come from a complete period only', () => {
    const p = L.periodLevels(ser(b), 'day');
    expect([p.ph[3], p.ph[4], p.pl[4], p.pc[4]]).toEqual([NaN, 110, 100, 105]);
    // data that starts at 06:00 cannot know that day's high
    const q = L.periodLevels(ser(b.slice(1)), 'day');
    expect(q.ph[3]).toBeNaN();
    expect(q.open[0]).toBeNaN();
    expect(q.open[3]).toBe(105);
  });
  it('classic, Fibonacci, Camarilla and Woodie pivots', () => {
    const p = 315 / 3;
    const g = (type: number) => Object.fromEntries(Object.entries(L.pivots(ser(b), 'day', type)).map(([k, v]) => [k, v[4]]));
    expect(g(0)).toEqual({ p, r1: 110, s1: 100, r2: 115, s2: 95, r3: 120, s3: 90 });
    expect(g(1).r1).toBeCloseTo(p + 3.82, 9);
    expect(g(2).r3).toBeCloseTo(105 + 1.1 * 10 / 4, 9);
    expect(g(3).p).toBe((110 + 100 + 2 * 105) / 4);
  });
  it('opening range appears after it is complete', () => {
    const r = L.openingRange(ser(b), 720);
    expect([r.high[1], r.high[2], r.low[2], r.high[4], r.high[5]]).toEqual([NaN, 110, 100, NaN, NaN]);
  });
  it('swing levels appear only after confirmation', () => {
    const r = L.fractals([1, 2, 5, 2, 1, 1], [1, 1, 1, 1, 1, 1], 2);
    expect(r.swingHigh).toEqual([NaN, NaN, NaN, NaN, 5, 5]);
  });
});

describe('formula language: studies as functions', () => {
  const d = ser(candles(200));
  it('default and explicit parameters, named outputs', () => {
    expect(compile('tsi(25,13,7)')(d)).toEqual(L.tsi(d.c).tsi);
    expect(compile('tsi_signal()')(d)).toEqual(L.tsi(d.c).signal);
    expect(compile('smma(5)')(d)).toEqual(rma(d.c, 5));
    expect(compile('ema(close, 9)')(d)).toEqual(ema(d.c, 9)); // built-in functions win over studies of the same name
    expect(compile('sma(close, 4)')(d)).toEqual(sma(d.c, 4));
  });
  it('explains mistakes', () => {
    expect(validate('tsi_nope()')).toContain('tsi, signal');
    expect(validate('cmo(1,2)')).toContain('at most 1');
    expect(validate('nosuch(3)')).toContain('unknown function');
  });
});

const pivots = (...p: number[]): Pivot[] => p.map((x, i) => ({ i: i * 10, p: x, dir: (i ? (x > p[i - 1] ? 1 : -1) : p[1] > x ? -1 : 1) as 1 | -1, ci: i * 10 + 2 }));

describe('swings', () => {
  it('alternate, sit at the extremes and are confirmed by the reversal', () => {
    const p = [100, 105, 110, 108, 104, 99, 101, 106];
    const s = swings(p, p, 0.05);
    expect(s.map((x) => [x.i, x.p, x.dir])).toEqual([[0, 100, -1], [2, 110, 1], [5, 99, -1], [7, 106, 1]]);
    expect(s[1].ci).toBe(4);
    expect(s[3].ci).toBeNaN();
  });
  it('starts with a high when price falls first', () => {
    const p = [100, 94, 99, 90];
    expect(swings(p, p, 0.05).map((x) => x.dir)).toEqual([1, -1, 1, -1]);
  });
  it('random data: always alternating, extremes correct between neighbours', () => {
    const b = ser(candles(800, 11));
    const s = swings(b.h, b.l, 0.03);
    expect(s.length).toBeGreaterThan(5);
    for (let k = 1; k < s.length; k++) {
      expect(s[k].dir).toBe(-s[k - 1].dir);
      expect(s[k].i).toBeGreaterThanOrEqual(s[k - 1].i);
      const seg = s[k].dir > 0 ? Math.max(...b.h.slice(s[k - 1].i + 1, s[k].i + 1)) : Math.min(...b.l.slice(s[k - 1].i + 1, s[k].i + 1));
      expect(s[k].p).toBe(seg);
    }
  });
});

describe('harmonic patterns', () => {
  it('recognises an exact bullish Gartley and not the others', () => {
    // X 0+100, A 200, B = 200 − 61.8, C = B + 0.618·61.8, D = 200 − 78.6
    const B = 138.2,
      C = 138.2 + 0.618 * 61.8,
      D = 121.4;
    const r = harmonics(pivots(100, 200, B, C, D), { recent: 1 });
    expect(r[0]).toMatchObject({ name: 'Gartley', dir: 1, state: 'complete' });
    expect(r[0].score).toBeGreaterThan(95);
    expect(r[0].prz[0]).toBeLessThanOrEqual(D);
    expect(r[0].prz[1]).toBeGreaterThanOrEqual(D);
    expect(r.map((x) => x.name)).not.toContain('Bat');
  });
  it('bearish Bat and Butterfly, mirrored', () => {
    const bat = harmonics(pivots(200, 100, 145, 115, 100 + 88.6), { recent: 1 });
    expect(bat.some((x) => x.name === 'Bat' && x.dir === -1)).toBe(true);
    const fly = harmonics(pivots(200, 100, 178.6, 120, 227), { recent: 1 });
    expect(fly.some((x) => x.name === 'Butterfly' && x.dir === -1)).toBe(true);
  });
  it('AB=CD needs equal legs', () => {
    expect(harmonics(pivots(90, 150, 100, 130, 80), { recent: 1 }).some((x) => x.name === 'AB=CD')).toBe(true);
    expect(harmonics(pivots(90, 150, 100, 130, 92), { recent: 1 }).some((x) => x.name === 'AB=CD')).toBe(false);
  });
  it('a forming pattern gives the zone and disappears once price passes it or C', () => {
    const B = 138.2,
      C = 138.2 + 0.618 * 61.8;
    const at = (last: number) => harmonics(pivots(100, 200, B, C, last), { recent: 1, last }).find((x) => x.name === 'Gartley' && x.state === 'forming');
    const f = at(150)!;
    expect(f.dir).toBe(1);
    expect(f.prz[0]).toBeLessThan(121.4);
    expect(f.prz[1]).toBeGreaterThan(121.4);
    expect(at(110)).toBeUndefined();
  });
  it('no pattern for noise ratios', () => {
    expect(harmonics(pivots(100, 200, 195, 199, 150), { recent: 1 })).toEqual([]);
  });
});

describe('Elliott impulse', () => {
  it('counts a textbook five-wave advance', () => {
    const e = elliott(pivots(100, 110, 104, 121, 115, 126));
    expect(e[0]).toMatchObject({ dir: 1, wave: 5 });
    expect(e[0].score).toBeGreaterThan(60);
  });
  it('mirrors for a decline', () => {
    expect(elliott(pivots(126, 116, 122, 105, 111, 100))[0]).toMatchObject({ dir: -1, wave: 5 });
  });
  it('hard rules: wave 2 past the start, wave 4 overlap, wave 3 shortest', () => {
    const five = (...p: number[]) => elliott(pivots(...p)).some((x) => x.wave === 5);
    expect(five(100, 110, 99, 121, 115, 126)).toBe(false);
    expect(five(100, 110, 104, 121, 109, 126)).toBe(false);
    expect(five(100, 112, 106, 117, 113, 130)).toBe(false); // 12, 11, 17
  });
  it('labels the A-B-C correction and the invalidation price', () => {
    const e = elliott(pivots(100, 110, 104, 121, 115, 126, 117, 122, 113));
    expect(e[0].wave).toBe(8);
    expect(elliott(pivots(100, 110, 104, 121)).find((x) => x.wave === 3)!.invalidation).toBe(110);
  });
});

describe('fair value gaps', () => {
  //        0   1   2   3(forming)
  const d = { o: [10, 11, 15, 15, 15], h: [11, 15, 17, 16, 16], l: [9, 11, 13, 14, 14], c: [11, 15, 15, 15, 15] };
  it('bullish gap between candle 1 high and candle 3 low', () => {
    expect(fairValueGaps(d)).toEqual([{ dir: 1, i: 1, lo: 11, hi: 13, end: -1 }]);
  });
  it('is not shown before its third candle has closed', () => {
    expect(fairValueGaps({ o: d.o.slice(0, 3), h: d.h.slice(0, 3), l: d.l.slice(0, 3), c: d.c.slice(0, 3) })).toEqual([]);
  });
  it('four mitigation modes', () => {
    const w = (l: number, c: number) => ({ o: [...d.o, 14, 14], h: [...d.h, 14, 14], l: [...d.l, l, l], c: [...d.c, c, c] });
    const end = (l: number, c: number, mode: any) => fairValueGaps(w(l, c), { mode })[0].end;
    expect(end(13, 14, 'touch')).toBe(5);
    expect(end(13, 14, 'half')).toBe(-1);
    expect(end(12, 14, 'half')).toBe(5);
    expect(end(11, 12, 'through')).toBe(5);
    expect(end(11, 12, 'close')).toBe(-1);
    expect(end(10, 10.5, 'close')).toBe(5);
  });
  it('bearish gap and minimum size', () => {
    const x = { o: [20, 18, 12, 12], h: [21, 18, 14, 13], l: [17, 12, 11, 11], c: [18, 12, 12, 12] };
    expect(fairValueGaps(x)[0]).toMatchObject({ dir: -1, lo: 14, hi: 17 });
    expect(fairValueGaps(x, { min: 4 })).toEqual([]);
  });
});

describe('candlestick patterns', () => {
  const at = (rows: number[][]) => {
    const r = candlePatterns(rows.map((x) => x[0]), rows.map((x) => x[1]), rows.map((x) => x[2]), rows.map((x) => x[3]));
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v[v.length - 1]]));
  };
  it('engulfing both ways', () => {
    expect(at([[10, 10.2, 8.9, 9], [8.9, 10.6, 8.8, 10.5]]).engulfing).toBe(1);
    expect(at([[9, 10.2, 8.9, 10], [10.1, 10.2, 8.5, 8.8]]).engulfing).toBe(-1);
  });
  it('doji, marubozu, inside, outside, three soldiers', () => {
    expect(at([[10, 11, 9, 10.05]]).doji).toBe(1);
    expect(at([[10, 12, 10, 12]]).marubozu).toBe(1);
    expect(at([[10, 12, 9, 11], [10.5, 11.5, 9.5, 10.8]]).inside).toBe(1);
    expect(at([[10, 11, 9.5, 10.5], [10.5, 11.2, 9, 9.2]]).outside).toBe(-1);
    expect(at([[10, 11.1, 9.9, 11], [10.5, 12.1, 10.4, 12], [11.5, 13.1, 11.4, 13]]).soldiers).toBe(1);
  });
  it('a hammer needs a preceding decline', () => {
    const body = [5, 5.1, 3, 5.05 + 0.15];
    const down = [10, 9, 8, 7, 6, 5].map((x) => [x + 0.5, x + 0.6, x - 0.1, x]);
    const upw = [1, 2, 3, 4, 5].map((x) => [x - 0.5, x + 0.1, x - 0.6, x]);
    const ham = [5, 5.25, 3, 5.2];
    expect(at([...down, ham]).hammer).toBe(1);
    expect(at([...upw, ham]).hammer).toBe(0);
    expect(body.length).toBe(4);
  });
});

describe('scanner', () => {
  it('documented rating by bars back', () => {
    expect([0, 1, 2, 4, 5].map(studyRating)).toEqual(['Excellent', 'Very good', 'Good', 'Good', 'Fair']);
  });
  const b = Array.from({ length: 40 }, (_, i): Candle => ({ t: i * 60_000, o: 10, h: 11, l: 9, c: i === 37 ? 12 : 10, v: i === 37 ? 5 : 1, vb: 0.5 }));
  it('all conditions must hold on one bar; any needs one; lookback limits the search', () => {
    const s = (conditions: string[], mode: 'all' | 'any', lookback: number) => scan(b, { kind: 'study', conditions, mode, lookback });
    expect(s(['close > 11', 'volume > 2'], 'all', 3)[0]).toMatchObject({ barsBack: 2, rating: 'Good' });
    expect(s(['close > 11', 'volume > 2'], 'all', 1)).toEqual([]);
    expect(s(['close > 11', 'close[1] > 11'], 'all', 5)).toEqual([]);
    expect(s(['close > 11', 'bar == 39'], 'any', 0)[0].text).toBe('bar == 39');
    expect(s(['highest(close, 500) > 0'], 'all', 5)).toEqual([]); // unknown (NaN) is not true
  });
  it('every preset compiles and runs', () => {
    const c = candles(400, 5);
    for (const p of SCAN_PRESETS) {
      for (const x of p.conditions) expect(validate(x), x).toBeNull();
      expect(Array.isArray(scan(c, { kind: 'study', conditions: p.conditions, mode: 'all', lookback: p.lookback }))).toBe(true);
    }
  });
  it('pattern scans report direction and level', () => {
    for (let seed = 1; seed < 40; seed++)
      for (const spec of [{ kind: 'harmonic', pct: 3, tol: 8, forming: true }, { kind: 'elliott', pct: 3, waves: [2, 3, 4, 5] }] as const)
        for (const h of scan(candles(400, seed), spec as any)) {
          expect(Math.abs(h.dir)).toBe(1);
          expect(isFinite(h.level)).toBe(true);
          expect(h.score).toBeGreaterThanOrEqual(0);
          expect(h.score).toBeLessThanOrEqual(100);
          expect(h.barsBack).toBeGreaterThanOrEqual(0);
        }
  });
});
