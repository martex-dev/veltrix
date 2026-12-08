/**
 * Indicator library. Pure functions over number[] series. Warm-up values are NaN.
 * Formulas follow the standard published definitions (Wilder smoothing for
 * RSI/ATR/ADX, population std-dev for Bollinger, etc.) and are validated
 * against reference values in tests/indicators.test.ts.
 */
// MotiveWave strategy indicators live in their own module (they import the primitives from here; the cycle is safe: only used at call time)
import * as MWI from './mwIndicators';
export type S = number[];

const nan = (n: number) => new Array(n).fill(NaN);

export function sma(x: S, n: number): S {
  const o = nan(x.length);
  let s = 0,
    c = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (isNaN(v)) {
      s = 0;
      c = 0;
      continue;
    }
    s += v;
    c++;
    if (c > n) {
      s -= x[i - n];
      c = n;
    }
    if (c === n) o[i] = s / n;
  }
  return o;
}

export function ema(x: S, n: number): S {
  const o = nan(x.length);
  const k = 2 / (n + 1);
  let prev = NaN,
    seed = 0,
    c = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (isNaN(v)) continue;
    if (isNaN(prev)) {
      seed += v;
      c++;
      if (c === n) {
        prev = seed / n; // SMA seed
        o[i] = prev;
      }
    } else {
      prev = v * k + prev * (1 - k);
      o[i] = prev;
    }
  }
  return o;
}

/** Wilder's smoothing (RMA) */
export function rma(x: S, n: number): S {
  const o = nan(x.length);
  let prev = NaN,
    seed = 0,
    c = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (isNaN(v)) continue;
    if (isNaN(prev)) {
      seed += v;
      c++;
      if (c === n) {
        prev = seed / n;
        o[i] = prev;
      }
    } else {
      prev = (prev * (n - 1) + v) / n;
      o[i] = prev;
    }
  }
  return o;
}

export function wma(x: S, n: number): S {
  const o = nan(x.length);
  const den = (n * (n + 1)) / 2;
  for (let i = n - 1; i < x.length; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += x[i - j] * (n - j);
    o[i] = s / den;
  }
  return o;
}

export function dema(x: S, n: number) {
  const e1 = ema(x, n),
    e2 = ema(e1, n);
  return e1.map((v, i) => 2 * v - e2[i]);
}
export function tema(x: S, n: number) {
  const e1 = ema(x, n),
    e2 = ema(e1, n),
    e3 = ema(e2, n);
  return e1.map((v, i) => 3 * v - 3 * e2[i] + e3[i]);
}
export function hma(x: S, n: number) {
  const a = wma(x, Math.max(1, Math.floor(n / 2))),
    b = wma(x, n);
  return wma(
    a.map((v, i) => 2 * v - b[i]),
    Math.max(1, Math.round(Math.sqrt(n))),
  );
}
export function vwma(c: S, v: S, n: number) {
  const pv = sma(c.map((x, i) => x * v[i]), n),
    vv = sma(v, n);
  return pv.map((x, i) => x / vv[i]);
}

export function stdev(x: S, n: number): S {
  const o = nan(x.length);
  for (let i = n - 1; i < x.length; i++) {
    let m = 0;
    for (let j = 0; j < n; j++) m += x[i - j];
    m /= n;
    let s = 0;
    for (let j = 0; j < n; j++) s += (x[i - j] - m) ** 2;
    o[i] = Math.sqrt(s / n);
  }
  return o;
}

export function rsi(c: S, n = 14): S {
  const g = nan(c.length),
    l = nan(c.length);
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g[i] = d > 0 ? d : 0;
    l[i] = d < 0 ? -d : 0;
  }
  const ag = rma(g, n),
    al = rma(l, n);
  return ag.map((v, i) => (isNaN(v) ? NaN : al[i] === 0 ? 100 : 100 - 100 / (1 + v / al[i])));
}

export function macd(c: S, f = 12, s = 26, sig = 9) {
  const ef = ema(c, f),
    es = ema(c, s);
  const line = ef.map((v, i) => v - es[i]);
  const signal = ema(line, sig);
  return { line, signal, hist: line.map((v, i) => v - signal[i]) };
}

export function bollinger(c: S, n = 20, k = 2) {
  const m = sma(c, n),
    sd = stdev(c, n);
  return { mid: m, upper: m.map((v, i) => v + k * sd[i]), lower: m.map((v, i) => v - k * sd[i]), width: m.map((v, i) => (2 * k * sd[i]) / v), pctB: c.map((x, i) => (x - (m[i] - k * sd[i])) / (2 * k * sd[i])) };
}

export function trueRange(h: S, l: S, c: S): S {
  return h.map((hi, i) => (i === 0 ? hi - l[i] : Math.max(hi - l[i], Math.abs(hi - c[i - 1]), Math.abs(l[i] - c[i - 1]))));
}
export function atr(h: S, l: S, c: S, n = 14) {
  return rma(trueRange(h, l, c), n);
}

export function highest(x: S, n: number): S {
  const o = nan(x.length);
  for (let i = n - 1; i < x.length; i++) {
    let m = -Infinity;
    for (let j = 0; j < n; j++) if (x[i - j] > m) m = x[i - j];
    o[i] = m;
  }
  return o;
}
export function lowest(x: S, n: number): S {
  const o = nan(x.length);
  for (let i = n - 1; i < x.length; i++) {
    let m = Infinity;
    for (let j = 0; j < n; j++) if (x[i - j] < m) m = x[i - j];
    o[i] = m;
  }
  return o;
}

export function stochastic(h: S, l: S, c: S, n = 14, kS = 3, dS = 3) {
  const hh = highest(h, n),
    ll = lowest(l, n);
  const raw = c.map((v, i) => ((v - ll[i]) / (hh[i] - ll[i])) * 100);
  const k = sma(raw, kS);
  return { k, d: sma(k, dS) };
}

export function stochRsi(c: S, n = 14, sn = 14, kS = 3, dS = 3) {
  const r = rsi(c, n);
  const hh = highest(r, sn),
    ll = lowest(r, sn);
  const raw = r.map((v, i) => ((v - ll[i]) / (hh[i] - ll[i])) * 100);
  const k = sma(raw, kS);
  return { k, d: sma(k, dS) };
}

export function cci(h: S, l: S, c: S, n = 20) {
  const tp = h.map((v, i) => (v + l[i] + c[i]) / 3);
  const m = sma(tp, n);
  const o = nan(c.length);
  for (let i = n - 1; i < c.length; i++) {
    let md = 0;
    for (let j = 0; j < n; j++) md += Math.abs(tp[i - j] - m[i]);
    md /= n;
    o[i] = (tp[i] - m[i]) / (0.015 * md);
  }
  return o;
}

export function williamsR(h: S, l: S, c: S, n = 14) {
  const hh = highest(h, n),
    ll = lowest(l, n);
  return c.map((v, i) => ((hh[i] - v) / (hh[i] - ll[i])) * -100);
}

export function adx(h: S, l: S, c: S, n = 14) {
  const pdm = nan(c.length),
    ndm = nan(c.length);
  for (let i = 1; i < c.length; i++) {
    const up = h[i] - h[i - 1],
      dn = l[i - 1] - l[i];
    pdm[i] = up > dn && up > 0 ? up : 0;
    ndm[i] = dn > up && dn > 0 ? dn : 0;
  }
  const tr = trueRange(h, l, c);
  tr[0] = NaN;
  const atrS = rma(tr, n),
    p = rma(pdm, n),
    m = rma(ndm, n);
  const pdi = p.map((v, i) => (100 * v) / atrS[i]),
    ndi = m.map((v, i) => (100 * v) / atrS[i]);
  const dx = pdi.map((v, i) => (100 * Math.abs(v - ndi[i])) / (v + ndi[i]));
  return { adx: rma(dx, n), pdi, ndi };
}

export function obv(c: S, v: S) {
  const o = new Array(c.length).fill(0);
  for (let i = 1; i < c.length; i++) o[i] = o[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0);
  return o;
}

export function mfi(h: S, l: S, c: S, v: S, n = 14) {
  const tp = h.map((x, i) => (x + l[i] + c[i]) / 3);
  const o = nan(c.length);
  for (let i = n; i < c.length; i++) {
    let pos = 0,
      neg = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const f = tp[j] * v[j];
      if (tp[j] > tp[j - 1]) pos += f;
      else if (tp[j] < tp[j - 1]) neg += f;
    }
    o[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return o;
}

export function roc(c: S, n = 10) {
  return c.map((v, i) => (i >= n ? ((v - c[i - n]) / c[i - n]) * 100 : NaN));
}
export function momentum(c: S, n = 10) {
  return c.map((v, i) => (i >= n ? v - c[i - n] : NaN));
}

export function donchian(h: S, l: S, n = 20) {
  const u = highest(h, n),
    d = lowest(l, n);
  return { upper: u, lower: d, mid: u.map((v, i) => (v + d[i]) / 2) };
}

export function keltner(h: S, l: S, c: S, n = 20, k = 2, atrN = 10) {
  const m = ema(c, n),
    a = atr(h, l, c, atrN);
  return { mid: m, upper: m.map((v, i) => v + k * a[i]), lower: m.map((v, i) => v - k * a[i]) };
}

export function supertrend(h: S, l: S, c: S, n = 10, mult = 3) {
  const a = atr(h, l, c, n);
  const st = nan(c.length),
    dir = new Array(c.length).fill(0);
  let fu = NaN,
    fl = NaN,
    d = 1;
  for (let i = 0; i < c.length; i++) {
    if (isNaN(a[i])) continue;
    const mid = (h[i] + l[i]) / 2;
    const bu = mid + mult * a[i],
      bl = mid - mult * a[i];
    fu = isNaN(fu) || bu < fu || c[i - 1] > fu ? bu : fu;
    fl = isNaN(fl) || bl > fl || c[i - 1] < fl ? bl : fl;
    if (d === 1 && c[i] < fl) d = -1;
    else if (d === -1 && c[i] > fu) d = 1;
    st[i] = d === 1 ? fl : fu;
    dir[i] = d;
  }
  return { st, dir };
}

export function psar(h: S, l: S, step = 0.02, max = 0.2) {
  const o = nan(h.length);
  if (h.length < 2) return o;
  let up = h[1] > h[0],
    af = step,
    ep = up ? h[0] : l[0],
    sar = up ? l[0] : h[0];
  for (let i = 1; i < h.length; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, l[i - 1], i > 1 ? l[i - 2] : l[i - 1]);
      if (l[i] < sar) {
        up = false;
        sar = ep;
        ep = l[i];
        af = step;
      } else if (h[i] > ep) {
        ep = h[i];
        af = Math.min(max, af + step);
      }
    } else {
      sar = Math.max(sar, h[i - 1], i > 1 ? h[i - 2] : h[i - 1]);
      if (h[i] > sar) {
        up = true;
        sar = ep;
        ep = h[i];
        af = step;
      } else if (l[i] < ep) {
        ep = l[i];
        af = Math.min(max, af + step);
      }
    }
    o[i] = sar;
  }
  return o;
}

export function ichimoku(h: S, l: S, t = 9, k = 26, s = 52) {
  const mid = (n: number) => {
    const a = highest(h, n),
      b = lowest(l, n);
    return a.map((v, i) => (v + b[i]) / 2);
  };
  const tenkan = mid(t),
    kijun = mid(k);
  const spanA = tenkan.map((v, i) => (v + kijun[i]) / 2);
  return { tenkan, kijun, spanA, spanB: mid(s) };
}

export function aroon(h: S, l: S, n = 25) {
  const up = nan(h.length),
    dn = nan(h.length);
  for (let i = n; i < h.length; i++) {
    let hi = i,
      lo = i;
    for (let j = i - n; j <= i; j++) {
      if (h[j] >= h[hi]) hi = j;
      if (l[j] <= l[lo]) lo = j;
    }
    up[i] = (100 * (n - (i - hi))) / n;
    dn[i] = (100 * (n - (i - lo))) / n;
  }
  return { up, down: dn };
}

export function trix(c: S, n = 15) {
  const e = ema(ema(ema(c, n), n), n);
  return e.map((v, i) => (i > 0 ? ((v - e[i - 1]) / e[i - 1]) * 100 : NaN));
}

export function cmf(h: S, l: S, c: S, v: S, n = 20) {
  const mfv = c.map((x, i) => (h[i] === l[i] ? 0 : (((x - l[i]) - (h[i] - x)) / (h[i] - l[i])) * v[i]));
  const a = sma(mfv, n),
    b = sma(v, n);
  return a.map((x, i) => x / b[i]);
}

export function zscore(x: S, n = 20) {
  const m = sma(x, n),
    sd = stdev(x, n);
  return x.map((v, i) => (v - m[i]) / sd[i]);
}

export function linregSlope(x: S, n = 20) {
  const o = nan(x.length);
  const sx = (n * (n - 1)) / 2,
    sxx = ((n - 1) * n * (2 * n - 1)) / 6;
  for (let i = n - 1; i < x.length; i++) {
    let sy = 0,
      sxy = 0;
    for (let j = 0; j < n; j++) {
      sy += x[i - n + 1 + j];
      sxy += j * x[i - n + 1 + j];
    }
    o[i] = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  }
  return o;
}

/** annualised close-to-close historical volatility (log returns) */
export function histVol(c: S, n = 20, periodsPerYear = 365) {
  const r = c.map((v, i) => (i > 0 ? Math.log(v / c[i - 1]) : NaN));
  const o = nan(c.length);
  for (let i = n; i < c.length; i++) {
    let m = 0;
    for (let j = 0; j < n; j++) m += r[i - j];
    m /= n;
    let s = 0;
    for (let j = 0; j < n; j++) s += (r[i - j] - m) ** 2;
    o[i] = Math.sqrt(s / (n - 1)) * Math.sqrt(periodsPerYear);
  }
  return o;
}

/** Heikin-Ashi transformation */
export function heikinAshi(o: S, h: S, l: S, c: S) {
  const ho: number[] = [],
    hc: number[] = [],
    hh: number[] = [],
    hl: number[] = [];
  for (let i = 0; i < c.length; i++) {
    const close = (o[i] + h[i] + l[i] + c[i]) / 4;
    const open = i === 0 ? (o[i] + c[i]) / 2 : (ho[i - 1] + hc[i - 1]) / 2;
    ho.push(open);
    hc.push(close);
    hh.push(Math.max(h[i], open, close));
    hl.push(Math.min(l[i], open, close));
  }
  return { o: ho, h: hh, l: hl, c: hc };
}

export function crossover(a: S, b: S): boolean[] {
  return a.map((v, i) => i > 0 && v > b[i] && a[i - 1] <= b[i - 1]);
}
export function crossunder(a: S, b: S): boolean[] {
  return a.map((v, i) => i > 0 && v < b[i] && a[i - 1] >= b[i - 1]);
}

/** Zig-zag swing points (percent threshold) — used for swing profile / EW heuristics */
export function zigzag(h: S, l: S, pct = 0.02): { i: number; p: number; type: 'H' | 'L' }[] {
  const out: { i: number; p: number; type: 'H' | 'L' }[] = [];
  if (!h.length) return out;
  let dir = 0,
    extI = 0,
    extP = h[0];
  for (let i = 1; i < h.length; i++) {
    if (dir >= 0) {
      if (h[i] > extP || dir === 0) {
        if (h[i] > extP) {
          extP = h[i];
          extI = i;
        }
      }
      if (l[i] < extP * (1 - pct)) {
        out.push({ i: extI, p: extP, type: 'H' });
        dir = -1;
        extP = l[i];
        extI = i;
      }
    } else {
      if (l[i] < extP) {
        extP = l[i];
        extI = i;
      }
      if (h[i] > extP * (1 + pct)) {
        out.push({ i: extI, p: extP, type: 'L' });
        dir = 1;
        extP = h[i];
        extI = i;
      }
    }
  }
  out.push({ i: extI, p: extP, type: dir >= 0 ? 'H' : 'L' });
  return out;
}

export interface StudyDef {
  id: string;
  name: string;
  pane: 'overlay' | 'sub';
  params: { key: string; def: number; label?: string }[];
  /** returns named output series */
  calc: (d: { o: S; h: S; l: S; c: S; v: S; vb: S; t: S }, p: Record<string, number>) => Record<string, S>;
  category: string;
  /** outputs drawn as bars from zero */
  hist?: string[];
  /** horizontal guide levels in a sub pane */
  guides?: number[];
  /** horizontal levels: do not connect a change of value with a slanted line */
  step?: boolean;
  /** outputs are event markers (1 / −1) instead of lines */
  markers?: boolean;
  /** outputs for formulas only, not drawn */
  hide?: string[];
}

const P = (key: string, def: number, label?: string) => ({ key, def, label });

/** Registry of built-in studies available on charts */
export const STUDIES: StudyDef[] = [
  { id: 'sma', name: 'SMA', pane: 'overlay', category: 'Moving averages', params: [P('n', 20)], calc: (d, p) => ({ sma: sma(d.c, p.n) }) },
  { id: 'ema', name: 'EMA', pane: 'overlay', category: 'Moving averages', params: [P('n', 20)], calc: (d, p) => ({ ema: ema(d.c, p.n) }) },
  { id: 'wma', name: 'WMA', pane: 'overlay', category: 'Moving averages', params: [P('n', 20)], calc: (d, p) => ({ wma: wma(d.c, p.n) }) },
  { id: 'dema', name: 'DEMA', pane: 'overlay', category: 'Moving averages', params: [P('n', 20)], calc: (d, p) => ({ dema: dema(d.c, p.n) }) },
  { id: 'tema', name: 'TEMA', pane: 'overlay', category: 'Moving averages', params: [P('n', 20)], calc: (d, p) => ({ tema: tema(d.c, p.n) }) },
  { id: 'hma', name: 'Hull MA', pane: 'overlay', category: 'Moving averages', params: [P('n', 21)], calc: (d, p) => ({ hma: hma(d.c, p.n) }) },
  { id: 'vwma', name: 'VWMA', pane: 'overlay', category: 'Moving averages', params: [P('n', 20)], calc: (d, p) => ({ vwma: vwma(d.c, d.v, p.n) }) },
  { id: 'bb', name: 'Bollinger Bands', pane: 'overlay', category: 'Volatility', params: [P('n', 20), P('k', 2)], calc: (d, p) => { const b = bollinger(d.c, p.n, p.k); return { upper: b.upper, mid: b.mid, lower: b.lower }; } },
  { id: 'kc', name: 'Keltner Channel', pane: 'overlay', category: 'Volatility', params: [P('n', 20), P('k', 2)], calc: (d, p) => keltner(d.h, d.l, d.c, p.n, p.k) },
  { id: 'dc', name: 'Donchian Channel', pane: 'overlay', category: 'Volatility', params: [P('n', 20)], calc: (d, p) => donchian(d.h, d.l, p.n) },
  { id: 'st', name: 'SuperTrend', pane: 'overlay', category: 'Trend', params: [P('n', 10), P('mult', 3)], calc: (d, p) => ({ st: supertrend(d.h, d.l, d.c, p.n, p.mult).st }) },
  { id: 'psar', name: 'Parabolic SAR', pane: 'overlay', category: 'Trend', params: [P('step', 0.02), P('max', 0.2)], calc: (d, p) => ({ sar: psar(d.h, d.l, p.step, p.max) }) },
  { id: 'ichi', name: 'Ichimoku', pane: 'overlay', category: 'Trend', params: [P('t', 9), P('k', 26), P('s', 52)], calc: (d, p) => ichimoku(d.h, d.l, p.t, p.k, p.s) },
  { id: 'vwap', name: 'VWAP (daily)', pane: 'overlay', category: 'Volume', params: [P('k', 3, 'bands up to ±σ')], calc: (d, p) => { const r = vwapDaily(d); return vwapBands(r.vwap, r.sd, p.k); } },
  { id: 'rsi', name: 'RSI', pane: 'sub', category: 'Oscillators', params: [P('n', 14)], calc: (d, p) => ({ rsi: rsi(d.c, p.n) }) },
  { id: 'macd', name: 'MACD', pane: 'sub', category: 'Oscillators', params: [P('fast', 12), P('slow', 26), P('signal', 9)], calc: (d, p) => macd(d.c, p.fast, p.slow, p.signal) },
  { id: 'stoch', name: 'Stochastic', pane: 'sub', category: 'Oscillators', params: [P('n', 14), P('k', 3), P('d', 3)], calc: (d, p) => stochastic(d.h, d.l, d.c, p.n, p.k, p.d) },
  { id: 'stochrsi', name: 'Stoch RSI', pane: 'sub', category: 'Oscillators', params: [P('n', 14)], calc: (d, p) => stochRsi(d.c, p.n) },
  { id: 'cci', name: 'CCI', pane: 'sub', category: 'Oscillators', params: [P('n', 20)], calc: (d, p) => ({ cci: cci(d.h, d.l, d.c, p.n) }) },
  { id: 'wr', name: 'Williams %R', pane: 'sub', category: 'Oscillators', params: [P('n', 14)], calc: (d, p) => ({ wr: williamsR(d.h, d.l, d.c, p.n) }) },
  { id: 'adx', name: 'ADX / DMI', pane: 'sub', category: 'Trend', params: [P('n', 14)], calc: (d, p) => adx(d.h, d.l, d.c, p.n) },
  { id: 'aroon', name: 'Aroon', pane: 'sub', category: 'Trend', params: [P('n', 25)], calc: (d, p) => aroon(d.h, d.l, p.n) },
  { id: 'vortex', name: 'Vortex', pane: 'sub', category: 'Trend', params: [P('n', 21)], calc: (d, p) => { const v = MWI.vortex(d.h, d.l, d.c, p.n); return { 'VI+': v.viPlus, 'VI−': v.viMinus }; } },
  { id: 'coppock', name: 'Coppock', pane: 'sub', category: 'Oscillators', params: [P('r1', 14), P('r2', 11), P('w', 10)], calc: (d, p) => ({ coppock: MWI.coppock(d.c, p.r1, p.r2, p.w) }) },
  { id: 'elder', name: 'Elder Ray', pane: 'sub', category: 'Oscillators', params: [P('n', 13)], calc: (d, p) => { const e = MWI.elderRay(d.h, d.l, p.n); return { bull: e.bull, bear: e.bear }; } },
  { id: 'klinger', name: 'Klinger', pane: 'sub', category: 'Volume', params: [P('fast', 34), P('slow', 55), P('sig', 13)], calc: (d, p) => { const k = MWI.klinger(d.h, d.l, d.c, d.v, p.fast, p.slow, p.sig); return { ko: k.ko, signal: k.signal }; } },
  { id: 'cog', name: 'Center of Gravity', pane: 'sub', category: 'Oscillators', params: [P('n', 10), P('sig', 5)], calc: (d, p) => { const g = MWI.centerOfGravity(d.h, d.l, p.n, p.sig); return { cog: g.cog, signal: g.signal }; } },
  { id: 'eom', name: 'Ease of Movement', pane: 'sub', category: 'Volume', params: [P('n', 14)], calc: (d, p) => ({ eom: MWI.easeOfMovement(d.h, d.l, d.v, p.n) }) },
  { id: 'vidya', name: 'VIDYA', pane: 'overlay', category: 'Moving averages', params: [P('alpha', 0.2), P('n', 20)], calc: (d, p) => ({ vidya: MWI.vidya(d.c, p.alpha, p.n) }) },
  { id: 'fisher', name: 'Fisher Transform', pane: 'sub', category: 'Oscillators', params: [P('n', 10)], calc: (d, p) => { const f = MWI.fisherTransform(d.h, d.l, p.n, 1); return { fisher: f.fisher, signal: f.signal }; } },
  { id: 'trix', name: 'TRIX', pane: 'sub', category: 'Oscillators', params: [P('n', 15)], calc: (d, p) => ({ trix: trix(d.c, p.n) }) },
  { id: 'roc', name: 'Rate of Change', pane: 'sub', category: 'Oscillators', params: [P('n', 10)], calc: (d, p) => ({ roc: roc(d.c, p.n) }) },
  { id: 'mom', name: 'Momentum', pane: 'sub', category: 'Oscillators', params: [P('n', 10)], calc: (d, p) => ({ mom: momentum(d.c, p.n) }) },
  { id: 'atr', name: 'ATR', pane: 'sub', category: 'Volatility', params: [P('n', 14)], calc: (d, p) => ({ atr: atr(d.h, d.l, d.c, p.n) }) },
  { id: 'hv', name: 'Historical Volatility', pane: 'sub', category: 'Volatility', params: [P('n', 20), P('ppy', 365)], calc: (d, p) => ({ hv: histVol(d.c, p.n, p.ppy) }) },
  { id: 'obv', name: 'OBV', pane: 'sub', category: 'Volume', params: [], calc: (d) => ({ obv: obv(d.c, d.v) }) },
  { id: 'mfi', name: 'Money Flow Index', pane: 'sub', category: 'Volume', params: [P('n', 14)], calc: (d, p) => ({ mfi: mfi(d.h, d.l, d.c, d.v, p.n) }) },
  { id: 'cmf', name: 'Chaikin Money Flow', pane: 'sub', category: 'Volume', params: [P('n', 20)], calc: (d, p) => ({ cmf: cmf(d.h, d.l, d.c, d.v, p.n) }) },
  { id: 'zs', name: 'Z-Score', pane: 'sub', category: 'Statistics', params: [P('n', 20)], calc: (d, p) => ({ z: zscore(d.c, p.n) }) },
  { id: 'lrs', name: 'Linear Regression Slope', pane: 'sub', category: 'Statistics', params: [P('n', 20)], calc: (d, p) => ({ slope: linregSlope(d.c, p.n) }) },
  { id: 'delta', name: 'Bar Delta (taker)', pane: 'sub', category: 'Order flow', params: [], calc: (d) => ({ delta: d.vb.map((b, i) => 2 * b - d.v[i]) }) },
  { id: 'cvd', name: 'Cumulative Volume Delta', pane: 'sub', category: 'Order flow', params: [], calc: (d) => { let s = 0; return { cvd: d.vb.map((b, i) => (s += 2 * b - d.v[i])) }; } },
  { id: 'vol', name: 'Volume', pane: 'sub', category: 'Volume', params: [P('n', 20)], calc: (d, p) => ({ vol: d.v, ma: sma(d.v, p.n) }) },
];

/** a VWAP with bands at every whole σ below `k` and at `k` itself (up, dn) */
export function vwapBands(vwap: S, sd: S, k: number): Record<string, S> {
  const at = (q: number) => vwap.map((v, i) => v + q * sd[i]);
  const out: Record<string, S> = { vwap };
  if (!(k > 0)) return out;
  for (let q = 1; q < Math.min(k, 6); q++) ((out[`+${q}σ`] = at(q)), (out[`−${q}σ`] = at(-q)));
  out.up = at(k);
  out.dn = at(-k);
  return out;
}
function vwapDaily(d: { t: S; h: S; l: S; c: S; v: S }) {
  const out: number[] = [],
    sd: number[] = [];
  let pv = 0,
    vv = 0,
    p2 = 0,
    day = -1;
  for (let i = 0; i < d.c.length; i++) {
    const dd = Math.floor(d.t[i] / 86400000);
    if (dd !== day) {
      day = dd;
      pv = vv = p2 = 0;
    }
    const tp = (d.h[i] + d.l[i] + d.c[i]) / 3;
    pv += tp * d.v[i];
    vv += d.v[i];
    p2 += tp * tp * d.v[i];
    const m = vv > 0 ? pv / vv : NaN;
    out.push(m);
    sd.push(vv > 0 ? Math.sqrt(Math.max(0, p2 / vv - m * m)) : NaN);
  }
  return { vwap: out, sd };
}
