/**
 * Extended study library (session 18): the moving averages, oscillators, volatility, volume,
 * order-flow, level and statistics studies that MotiveWave and Sierra Chart list and Veltrix lacked.
 * Formulas are the standard published definitions. Every study is causal (bar i uses bars ≤ i)
 * except those marked "repaints", whose last leg can still change.
 */
import { atr, ema, highest, linregSlope, lowest, rma, rsi, sma, stdev, trueRange, vwapBands, wma, zigzag, type S, type StudyDef } from './indicators';
import { sessionSpans } from './sessionProfiles';
import { candlePatterns, fairValueGaps } from './patterns';

type D = Parameters<StudyDef['calc']>[0];
const DAY = 86_400_000;
const nan = (n: number): S => new Array(n).fill(NaN);
const map2 = (a: S, b: S, f: (x: number, y: number) => number): S => a.map((v, i) => f(v, b[i]));
const sub = (a: S, b: S) => map2(a, b, (x, y) => x - y);
const div = (a: S, b: S) => map2(a, b, (x, y) => (y === 0 ? NaN : x / y));
const chg = (x: S, n = 1): S => x.map((v, i) => (i >= n ? v - x[i - n] : NaN));
const hl2 = (d: D) => map2(d.h, d.l, (x, y) => (x + y) / 2);
const hlc3 = (d: D) => d.c.map((c, i) => (d.h[i] + d.l[i] + c) / 3);
const int = (n: number, min = 1) => Math.max(min, Math.round(n));
/** rolling window function; NaN until the window is full or while it holds a NaN */
export function rolling(x: S, n: number, f: (w: S) => number): S {
  const o = nan(x.length);
  let ok = 0;
  for (let i = 0; i < x.length; i++) {
    ok = isNaN(x[i]) ? 0 : ok + 1;
    if (ok >= n) o[i] = f(x.slice(i - n + 1, i + 1));
  }
  return o;
}
const sum = (x: S, n: number) => sma(x, n).map((v) => v * n);

// ───────── moving averages ─────────
export function alma(x: S, n = 9, offset = 0.85, sigma = 6): S {
  const m = offset * (n - 1),
    s = n / sigma;
  const w = Array.from({ length: n }, (_, i) => Math.exp(-((i - m) ** 2) / (2 * s * s)));
  const tw = w.reduce((a, b) => a + b, 0);
  return rolling(x, n, (k) => k.reduce((a, v, i) => a + v * w[i], 0) / tw);
}
/** Kaufman efficiency ratio: net move ÷ path length, 0…1 */
export function efficiency(x: S, n = 10): S {
  const path = sum(chg(x).map(Math.abs), n);
  return x.map((v, i) => (i < n || isNaN(path[i]) ? NaN : path[i] === 0 ? 0 : Math.abs(v - x[i - n]) / path[i]));
}
export function kama(x: S, n = 10, fast = 2, slow = 30): S {
  const er = efficiency(x, n);
  const o = nan(x.length);
  let prev = NaN;
  for (let i = 0; i < x.length; i++) {
    if (isNaN(er[i])) continue;
    if (isNaN(prev)) prev = x[i - 1];
    const sc = (er[i] * (2 / (fast + 1) - 2 / (slow + 1)) + 2 / (slow + 1)) ** 2;
    o[i] = prev = prev + sc * (x[i] - prev);
  }
  return o;
}
export function zlema(x: S, n = 20): S {
  const lag = Math.floor((n - 1) / 2);
  return ema(x.map((v, i) => (i >= lag ? 2 * v - x[i - lag] : NaN)), n);
}
/** Tillson T3 (volume factor v) */
export function t3(x: S, n = 5, v = 0.7): S {
  const e: S[] = [x];
  for (let k = 0; k < 6; k++) e.push(ema(e[k], n));
  const c1 = -(v ** 3),
    c2 = 3 * v * v + 3 * v ** 3,
    c3 = -6 * v * v - 3 * v - 3 * v ** 3,
    c4 = 1 + 3 * v + v ** 3 + 3 * v * v;
  return x.map((_, i) => c1 * e[6][i] + c2 * e[5][i] + c3 * e[4][i] + c4 * e[3][i]);
}
export const trima = (x: S, n = 20) => sma(sma(x, Math.ceil((n + 1) / 2)), Math.floor((n + 1) / 2));
export function sineWma(x: S, n = 14): S {
  const w = Array.from({ length: n }, (_, i) => Math.sin((Math.PI * (i + 1)) / (n + 1)));
  const tw = w.reduce((a, b) => a + b, 0);
  return rolling(x, n, (k) => k.reduce((a, v, i) => a + v * w[i], 0) / tw);
}
/** least-squares line through the last n values: end point, slope, standard error, R² */
export function linreg(x: S, n = 20) {
  const value = nan(x.length),
    se = nan(x.length),
    r2 = nan(x.length);
  const slope = linregSlope(x, n);
  for (let i = n - 1; i < x.length; i++) {
    if (isNaN(slope[i])) continue;
    let sy = 0;
    for (let j = 0; j < n; j++) sy += x[i - j];
    const my = sy / n,
      mx = (n - 1) / 2;
    const a = my - slope[i] * mx;
    let sse = 0,
      sst = 0;
    for (let j = 0; j < n; j++) {
      const y = x[i - n + 1 + j];
      sse += (y - (a + slope[i] * j)) ** 2;
      sst += (y - my) ** 2;
    }
    value[i] = a + slope[i] * (n - 1);
    se[i] = n > 2 ? Math.sqrt(sse / (n - 2)) : NaN;
    r2[i] = sst > 0 ? 1 - sse / sst : NaN;
  }
  return { value, slope, se, r2 };
}
const median = (w: S) => {
  const s = [...w].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const medianMa = (x: S, n = 20) => rolling(x, n, median);
export function mcginley(x: S, n = 14): S {
  const o = nan(x.length);
  let md = NaN;
  for (let i = 0; i < x.length; i++) {
    if (isNaN(x[i])) continue;
    md = isNaN(md) ? x[i] : md + (x[i] - md) / Math.max(1, n * (x[i] / md) ** 4); // ≥ 1 so a crash cannot overshoot price
    o[i] = md;
  }
  return o;
}
/** elastic volume-weighted MA: the last n bars' volume is the "float" */
export function evwma(c: S, v: S, n = 20): S {
  const N = sum(v, n);
  const o = nan(c.length);
  let prev = NaN;
  for (let i = 0; i < c.length; i++) {
    if (!(N[i] > 0)) continue;
    if (isNaN(prev)) prev = c[i];
    o[i] = prev = ((N[i] - v[i]) * prev + v[i] * c[i]) / N[i];
  }
  return o;
}
/** Ehlers fractal adaptive MA (n is made even) */
export function frama(h: S, l: S, n = 16): S {
  const len = Math.max(2, Math.round(n / 2) * 2),
    half = len / 2;
  const o = nan(h.length);
  const hh = highest(h, half),
    ll = lowest(l, half),
    H = highest(h, len),
    L = lowest(l, len);
  let prev = NaN;
  for (let i = len - 1; i < h.length; i++) {
    const n1 = (hh[i - half] - ll[i - half]) / half,
      n2 = (hh[i] - ll[i]) / half,
      n3 = (H[i] - L[i]) / len;
    const dim = n1 + n2 > 0 && n3 > 0 ? Math.log((n1 + n2) / n3) / Math.LN2 : 1;
    const a = Math.min(1, Math.max(0.01, Math.exp(-4.6 * (dim - 1))));
    const p = (h[i] + l[i]) / 2;
    o[i] = prev = isNaN(prev) ? p : a * p + (1 - a) * prev;
  }
  return o;
}
/** Ehlers two-pole super smoother */
export function superSmoother(x: S, n = 10): S {
  const a1 = Math.exp((-Math.SQRT2 * Math.PI) / n);
  const c2 = 2 * a1 * Math.cos((Math.SQRT2 * Math.PI) / n),
    c3 = -a1 * a1,
    c1 = 1 - c2 - c3;
  const o = nan(x.length);
  for (let i = 0; i < x.length; i++) {
    const y1 = o[i - 1],
      y2 = o[i - 2];
    o[i] = i < 2 || isNaN(y1) || isNaN(y2) ? x[i] : (c1 * (x[i] + x[i - 1])) / 2 + c2 * y1 + c3 * y2;
  }
  return o;
}

// ───────── oscillators ─────────
export function tsi(c: S, r = 25, s = 13, sig = 7) {
  const m = chg(c);
  const t = div(ema(ema(m, r), s), ema(ema(m.map(Math.abs), r), s)).map((v) => v * 100);
  return { tsi: t, signal: ema(t, sig) };
}
export function ultimate(h: S, l: S, c: S, a = 7, b = 14, k = 28): S {
  const bp = c.map((v, i) => (i ? v - Math.min(l[i], c[i - 1]) : NaN));
  const tr = trueRange(h, l, c).map((v, i) => (i ? v : NaN));
  const q = (n: number) => div(sum(bp, n), sum(tr, n));
  const [x, y, z] = [q(a), q(b), q(k)];
  return x.map((v, i) => (100 * (4 * v + 2 * y[i] + z[i])) / 7);
}
export function cmo(c: S, n = 14): S {
  const d = chg(c);
  const up = sum(d.map((v) => Math.max(0, v)), n),
    dn = sum(d.map((v) => Math.max(0, -v)), n);
  return up.map((u, i) => (isNaN(u) ? NaN : u + dn[i] === 0 ? 0 : (100 * (u - dn[i])) / (u + dn[i])));
}
export const awesome = (d: D, f = 5, s = 34) => sub(sma(hl2(d), f), sma(hl2(d), s));
export function ppo(x: S, f = 12, s = 26, sig = 9) {
  const slow = ema(x, s);
  const line = map2(ema(x, f), slow, (a, b) => (100 * (a - b)) / b);
  const signal = ema(line, sig);
  return { line, signal, hist: sub(line, signal) };
}
/** detrended price: price n/2 + 1 bars ago minus the current SMA (causal form) */
export function dpo(c: S, n = 20): S {
  const m = sma(c, n),
    k = Math.floor(n / 2) + 1;
  return c.map((_, i) => (i >= k ? c[i - k] - m[i] : NaN));
}
export function kst(c: S, sig = 9) {
  const r = (n: number) => c.map((v, i) => (i >= n ? 100 * (v / c[i - n] - 1) : NaN));
  const parts = ([[10, 10], [15, 10], [20, 10], [30, 15]] as const).map(([a, b]) => sma(r(a), b));
  const line = c.map((_, i) => parts.reduce((s, p, k) => s + (k + 1) * p[i], 0));
  return { kst: line, signal: sma(line, sig) };
}
export function massIndex(h: S, l: S, n = 9, k = 25): S {
  const e = ema(sub(h, l), n);
  return sum(div(e, ema(e, n)), k);
}
/** Relative Vigor Index with symmetric 1-2-2-1 weighting */
export function rvi(d: D, n = 10) {
  const sw = (x: S): S => x.map((v, i) => (i >= 3 ? (v + 2 * x[i - 1] + 2 * x[i - 2] + x[i - 3]) / 6 : NaN));
  const line = div(sma(sw(sub(d.c, d.o)), n), sma(sw(sub(d.h, d.l)), n));
  return { rvi: line, signal: sw(line) };
}
const percentRank = (x: S, n: number): S => x.map((v, i) => {
  if (i < n || isNaN(x[i - n]) || isNaN(v)) return NaN;
  let k = 0;
  for (let j = 1; j <= n; j++) if (x[i - j] < v) k++;
  return (100 * k) / n;
});
export function connorsRsi(c: S, n = 3, s = 2, r = 100): S {
  const streak: S = [];
  for (let i = 0; i < c.length; i++) {
    const p = streak[i - 1] ?? 0;
    streak.push(i === 0 || c[i] === c[i - 1] ? 0 : c[i] > c[i - 1] ? Math.max(0, p) + 1 : Math.min(0, p) - 1);
  }
  const a = rsi(c, n),
    b = rsi(streak, s),
    k = percentRank(c.map((v, i) => (i ? v / c[i - 1] - 1 : NaN)), r);
  return a.map((v, i) => (v + b[i] + k[i]) / 3);
}
const stochOf = (x: S, n: number): S => {
  const hi = rolling(x, n, (w) => Math.max(...w)),
    lo = rolling(x, n, (w) => Math.min(...w));
  let prev = NaN;
  return x.map((v, i) => (isNaN(hi[i]) ? NaN : (prev = hi[i] > lo[i] ? (100 * (v - lo[i])) / (hi[i] - lo[i]) : isNaN(prev) ? 50 : prev)));
};
/** Schaff trend cycle */
export function schaff(c: S, f = 23, s = 50, n = 10): S {
  const half = (x: S): S => {
    let p = NaN;
    return x.map((v) => (isNaN(v) ? NaN : (p = isNaN(p) ? v : p + 0.5 * (v - p))));
  };
  return half(stochOf(half(stochOf(sub(ema(c, f), ema(c, s)), n)), n));
}
export function kdj(d: D, n = 9, kS = 3, dS = 3) {
  const hh = highest(d.h, n),
    ll = lowest(d.l, n);
  const K: S = nan(d.c.length),
    Dd: S = nan(d.c.length);
  let k = 50,
    q = 50;
  for (let i = n - 1; i < d.c.length; i++) {
    const rsv = hh[i] > ll[i] ? (100 * (d.c[i] - ll[i])) / (hh[i] - ll[i]) : 50;
    K[i] = k = ((kS - 1) * k + rsv) / kS;
    Dd[i] = q = ((dS - 1) * q + k) / dS;
  }
  return { k: K, d: Dd, j: K.map((v, i) => 3 * v - 2 * Dd[i]) };
}
/** Blau stochastic momentum index */
export function smi(d: D, n = 10, a = 3, b = 3) {
  const hh = highest(d.h, n),
    ll = lowest(d.l, n);
  const m = d.c.map((c, i) => c - (hh[i] + ll[i]) / 2),
    r = sub(hh, ll);
  const line = div(ema(ema(m, a), b), ema(ema(r, a), b)).map((v) => 200 * v);
  return { smi: line, signal: ema(line, b) };
}
export function laguerreRsi(x: S, g = 0.5): S {
  let l0 = NaN,
    l1 = 0,
    l2 = 0,
    l3 = 0;
  return x.map((p) => {
    if (isNaN(p)) return NaN;
    if (isNaN(l0)) l0 = l1 = l2 = l3 = p;
    const [a, b, c] = [l0, l1, l2];
    l0 = (1 - g) * p + g * l0;
    l1 = -g * l0 + a + g * l1;
    l2 = -g * l1 + b + g * l2;
    l3 = -g * l2 + c + g * l3;
    let cu = 0,
      cd = 0;
    for (const [u, w] of [[l0, l1], [l1, l2], [l2, l3]]) u >= w ? (cu += u - w) : (cd += w - u);
    return cu + cd > 0 ? (100 * cu) / (cu + cd) : 50;
  });
}
export function choppiness(h: S, l: S, c: S, n = 14): S {
  const tr = sum(trueRange(h, l, c), n),
    hh = highest(h, n),
    ll = lowest(l, n);
  return tr.map((v, i) => (hh[i] > ll[i] ? (100 * Math.log10(v / (hh[i] - ll[i]))) / Math.log10(n) : NaN));
}
/** Bressert double-smoothed stochastic */
export const dss = (d: D, n = 10, s = 3): S => {
  const hh = highest(d.h, n),
    ll = lowest(d.l, n);
  const a = ema(d.c.map((c, i) => (hh[i] > ll[i] ? (100 * (c - ll[i])) / (hh[i] - ll[i]) : isNaN(hh[i]) ? NaN : 50)), s);
  return ema(stochOf(a, n), s);
};
export function randomWalk(d: D, n = 14) {
  const tr = trueRange(d.h, d.l, d.c);
  const up = nan(d.c.length),
    dn = nan(d.c.length);
  for (let i = n; i < d.c.length; i++) {
    let u = -Infinity,
      w = -Infinity,
      s = tr[i];
    for (let k = 2; k <= n; k++) {
      s += tr[i - k + 1];
      const den = (s / k) * Math.sqrt(k);
      if (!(den > 0)) continue;
      u = Math.max(u, (d.h[i] - d.l[i - k + 1]) / den);
      w = Math.max(w, (d.h[i - k + 1] - d.l[i]) / den);
    }
    if (u > -Infinity) [up[i], dn[i]] = [u, w];
  }
  return { high: up, low: dn };
}
/** polarized fractal efficiency (Hannula), EMA-smoothed */
export function pfe(c: S, n = 10, s = 5): S {
  const seg = chg(c).map((v) => Math.sqrt(v * v + 1));
  const path = sum(seg, n);
  return ema(c.map((v, i) => (i >= n ? (Math.sign(v - c[i - n]) * 100 * Math.sqrt((v - c[i - n]) ** 2 + n * n)) / path[i] : NaN)), s);
}
export function vhf(c: S, n = 28): S {
  const path = sum(chg(c).map(Math.abs), n);
  const hh = highest(c, n),
    ll = lowest(c, n);
  return c.map((_, i) => (path[i] > 0 ? (hh[i] - ll[i]) / path[i] : NaN));
}
/** relative momentum index: RSI of an m-bar change */
export function rmi(c: S, n = 20, m = 5): S {
  const d = chg(c, m);
  const u = rma(d.map((v) => Math.max(0, v)), n),
    w = rma(d.map((v) => Math.max(0, -v)), n);
  return u.map((x, i) => (isNaN(x) ? NaN : w[i] === 0 ? 100 : 100 - 100 / (1 + x / w[i])));
}
/** Dorsey relative volatility index: RSI-style ratio of up- and down-closes' standard deviation */
export function relVolIndex(c: S, n = 14, len = 10): S {
  const sd = stdev(c, len),
    d = chg(c);
  const u = rma(sd.map((v, i) => (isNaN(v) || isNaN(d[i]) ? NaN : d[i] > 0 ? v : 0)), n),
    w = rma(sd.map((v, i) => (isNaN(v) || isNaN(d[i]) ? NaN : d[i] < 0 ? v : 0)), n);
  return u.map((x, i) => (x + w[i] > 0 ? (100 * x) / (x + w[i]) : NaN));
}

// ───────── volatility ─────────
/** TTM squeeze: on (1) while the Bollinger Bands are inside the Keltner Channel; momentum = regression of price against its mid-range */
export function squeeze(d: D, n = 20, bb = 2, kc = 1.5) {
  const m = sma(d.c, n),
    sd = stdev(d.c, n),
    rng = sma(trueRange(d.h, d.l, d.c), n);
  const hh = highest(d.h, n),
    ll = lowest(d.l, n);
  const x = d.c.map((c, i) => c - ((hh[i] + ll[i]) / 2 + m[i]) / 2);
  return { hist: linreg(x, n).value, on: m.map((v, i) => (isNaN(v) ? NaN : bb * sd[i] < kc * rng[i] ? 1 : 0)) };
}
export const ulcer = (c: S, n = 14): S => {
  const hh = highest(c, n);
  const dd = c.map((v, i) => (100 * (v - hh[i])) / hh[i]);
  return sma(dd.map((v) => v * v), n).map(Math.sqrt);
};
const parkinson = (d: D, n: number, ppy: number) => sma(map2(d.h, d.l, (h, l) => Math.log(h / l) ** 2 / (4 * Math.LN2)), n).map((v) => Math.sqrt(v * ppy));
const garmanKlass = (d: D, n: number, ppy: number) => sma(d.c.map((c, i) => 0.5 * Math.log(d.h[i] / d.l[i]) ** 2 - (2 * Math.LN2 - 1) * Math.log(c / d.o[i]) ** 2), n).map((v) => Math.sqrt(Math.max(0, v) * ppy));

// ───────── volume ─────────
const clv = (d: D): S => d.c.map((c, i) => (d.h[i] > d.l[i] ? (2 * c - d.h[i] - d.l[i]) / (d.h[i] - d.l[i]) : 0));
const cum = (x: S): S => {
  let s = 0;
  return x.map((v) => (s += isNaN(v) ? 0 : v));
};
export const accDist = (d: D) => cum(map2(clv(d), d.v, (a, b) => a * b));
/** Negative / positive volume index (start 1000) */
export function volIndex(c: S, v: S, positive: boolean): S {
  let x = 1000;
  return c.map((p, i) => (i && (positive ? v[i] > v[i - 1] : v[i] < v[i - 1]) ? (x *= p / c[i - 1]) : x));
}
export function twiggs(d: D, n = 21): S {
  const num = d.c.map((c, i) => {
    if (!i) return NaN;
    const hi = Math.max(d.h[i], d.c[i - 1]),
      lo = Math.min(d.l[i], d.c[i - 1]);
    return hi > lo ? ((2 * c - hi - lo) / (hi - lo)) * d.v[i] : 0;
  });
  return div(rma(num, n), rma(d.v.map((v, i) => (i ? v : NaN)), n));
}
/** volume (or price) zone oscillator: 100·EMA(signed)/EMA(total) */
const zone = (c: S, x: S, n: number): S => div(ema(x.map((v, i) => (i ? Math.sign(c[i] - c[i - 1]) * v : NaN)), n), ema(x.map((v, i) => (i ? v : NaN)), n)).map((v) => 100 * v);
/** Weis wave: volume accumulated over each closing-price swing (reversal in %); sign = direction of the wave */
export function weisWave(c: S, v: S, pct = 0.5): S {
  const o = nan(c.length);
  let dir = 1,
    ext = c[0],
    acc = 0;
  for (let i = 0; i < c.length; i++) {
    if (dir > 0 ? c[i] <= ext * (1 - pct / 100) : c[i] >= ext * (1 + pct / 100)) {
      dir = -dir;
      ext = c[i];
      acc = 0;
    } else ext = dir > 0 ? Math.max(ext, c[i]) : Math.min(ext, c[i]);
    acc += v[i];
    o[i] = dir * acc;
  }
  return o;
}

// ───────── levels ─────────
/** start of the UTC day / ISO week / month that contains t */
export function periodStart(t: number, kind: 'day' | 'week' | 'month'): number {
  const day = Math.floor(t / DAY) * DAY;
  if (kind === 'day') return day;
  const x = new Date(day);
  if (kind === 'month') return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1);
  return day - ((x.getUTCDay() + 6) % 7) * DAY;
}
/**
 * Per bar: the current period's open/high/low so far and the previous complete period's H/L/C.
 * The first period in the data may be cut off, so nothing is derived from it.
 */
export function periodLevels(d: Pick<D, 't' | 'o' | 'h' | 'l' | 'c'>, kind: 'day' | 'week' | 'month') {
  const n = d.c.length;
  const out = { open: nan(n), hi: nan(n), lo: nan(n), ph: nan(n), pl: nan(n), pc: nan(n), start: nan(n) };
  let cur = NaN,
    o = NaN,
    h = NaN,
    l = NaN,
    complete = false;
  let prev: [number, number, number] | null = null;
  for (let i = 0; i < n; i++) {
    const s = periodStart(d.t[i], kind);
    if (s !== cur) {
      prev = complete ? [h, l, d.c[i - 1]] : null;
      complete = d.t[i] === s; // data starts in the middle of its first period
      cur = s;
      o = d.o[i];
      h = d.h[i];
      l = d.l[i];
    } else {
      h = Math.max(h, d.h[i]);
      l = Math.min(l, d.l[i]);
    }
    out.start[i] = s;
    if (complete) [out.open[i], out.hi[i], out.lo[i]] = [o, h, l];
    if (prev) [out.ph[i], out.pl[i], out.pc[i]] = prev;
  }
  return out;
}
/** pivot points from the previous period. type 0 classic, 1 Fibonacci, 2 Camarilla, 3 Woodie */
export function pivots(d: D, kind: 'day' | 'week' | 'month', type = 0): Record<string, S> {
  const L = periodLevels(d, kind);
  const k: Record<string, S> = { p: [], r1: [], s1: [], r2: [], s2: [], r3: [], s3: [] };
  for (let i = 0; i < d.c.length; i++) {
    const [h, l, c, r] = [L.ph[i], L.pl[i], L.pc[i], L.ph[i] - L.pl[i]];
    const p = type === 3 ? (h + l + 2 * L.open[i]) / 4 : (h + l + c) / 3;
    const m = type === 1 ? [0.382, 0.618, 1] : [1.1 / 12, 1.1 / 6, 1.1 / 4];
    const [r1, s1, r2, s2, r3, s3] =
      type === 1 ? [p + m[0] * r, p - m[0] * r, p + m[1] * r, p - m[1] * r, p + m[2] * r, p - m[2] * r]
      : type === 2 ? [c + m[0] * r, c - m[0] * r, c + m[1] * r, c - m[1] * r, c + m[2] * r, c - m[2] * r]
      : [2 * p - l, 2 * p - h, p + r, p - r, h + 2 * (p - l), l - 2 * (h - p)];
    for (const [key, v] of Object.entries({ p, r1, s1, r2, s2, r3, s3 })) k[key].push(v);
  }
  return k;
}
/** high/low of the first `min` minutes of each UTC day (drawn once the range is complete) */
export function openingRange(d: D, min = 60): Record<string, S> {
  const n = d.c.length;
  const hi = nan(n),
    lo = nan(n);
  const L = periodLevels(d, 'day');
  let h = NaN,
    l = NaN,
    day = NaN;
  for (let i = 0; i < n; i++) {
    if (isNaN(L.open[i])) continue;
    const el = d.t[i] - L.start[i];
    if (L.start[i] !== day) {
      day = L.start[i];
      h = -Infinity;
      l = Infinity;
    }
    if (el < min * 60_000) {
      h = Math.max(h, d.h[i]);
      l = Math.min(l, d.l[i]);
    } else [hi[i], lo[i]] = [h, l];
  }
  return { high: hi, low: lo, mid: map2(hi, lo, (a, b) => (a + b) / 2) };
}
/** average range of the last n complete days projected from today's low and high (DeepCharts ADR target) */
export function adrTargets(d: D, n = 14): Record<string, S> {
  const L = periodLevels(d, 'day');
  const ranges: number[] = [];
  const up = nan(d.c.length),
    dn = nan(d.c.length);
  let day = NaN;
  for (let i = 0; i < d.c.length; i++) {
    if (L.start[i] !== day) {
      day = L.start[i];
      if (!isNaN(L.ph[i])) ranges.push(L.ph[i] - L.pl[i]);
    }
    if (ranges.length < n || isNaN(L.lo[i])) continue;
    const a = ranges.slice(-n).reduce((s, v) => s + v, 0) / n;
    up[i] = L.lo[i] + a;
    dn[i] = L.hi[i] - a;
  }
  return { up, dn };
}
/** Williams fractals: the last confirmed swing high and low (a swing needs k lower highs on both sides) */
export function fractals(h: S, l: S, k = 2): Record<string, S> {
  const up = nan(h.length),
    dn = nan(h.length);
  let u = NaN,
    w = NaN;
  for (let i = 0; i < h.length; i++) {
    const m = i - k;
    if (m >= k) {
      let isH = true,
        isL = true;
      for (let j = 1; j <= k; j++) {
        if (h[m - j] >= h[m] || h[m + j] >= h[m]) isH = false;
        if (l[m - j] <= l[m] || l[m + j] <= l[m]) isL = false;
      }
      if (isH) u = h[m];
      if (isL) w = l[m];
    }
    up[i] = u;
    dn[i] = w;
  }
  return { swingHigh: up, swingLow: dn };
}
/** long/short trailing stop at k·ATR from the best price since the last flip */
export function chandelier(d: D, n = 22, k = 3): Record<string, S> {
  const a = atr(d.h, d.l, d.c, n),
    hh = highest(d.h, n),
    ll = lowest(d.l, n);
  const L = nan(d.c.length),
    Sh = nan(d.c.length);
  let dir = 1,
    ls = NaN,
    ss = NaN;
  for (let i = 0; i < d.c.length; i++) {
    if (isNaN(a[i])) continue;
    const l = hh[i] - k * a[i],
      s = ll[i] + k * a[i];
    const pl = ls,
      ps = ss;
    ls = !isNaN(pl) && d.c[i - 1] > pl ? Math.max(l, pl) : l;
    ss = !isNaN(ps) && d.c[i - 1] < ps ? Math.min(s, ps) : s;
    if (dir > 0 && d.c[i] < pl) dir = -1;
    else if (dir < 0 && d.c[i] > ps) dir = 1;
    if (dir > 0) L[i] = ls;
    else Sh[i] = ss;
  }
  return { long: L, short: Sh };
}
function vwapPeriod(d: D, kind: 'day' | 'week' | 'month' | 'cash', k: number): Record<string, S> {
  const sd: S = [],
    vw: S = [];
  // a US session's VWAP runs on until the next one opens
  const opens = kind === 'cash' && d.t.length ? sessionSpans(d.t[0] - 4 * 86_400_000, d.t[d.t.length - 1], 'rth').map((x) => x.from) : [];
  let pv = 0,
    vv = 0,
    p2 = 0,
    oi = -1,
    cur = NaN;
  hlc3(d).forEach((tp, i) => {
    while (oi + 1 < opens.length && opens[oi + 1] <= d.t[i]) oi++;
    const s = kind === 'cash' ? oi : periodStart(d.t[i], kind);
    if (s !== cur) (cur = s), (pv = vv = p2 = 0);
    pv += tp * d.v[i];
    vv += d.v[i];
    p2 += tp * tp * d.v[i];
    const m = vv > 0 ? pv / vv : NaN;
    vw.push(m);
    sd.push(Math.sqrt(Math.max(0, p2 / vv - m * m)));
  });
  return vwapBands(vw, sd, k);
}
const shift = (x: S, k: number): S => x.map((_, i) => (i >= k ? x[i - k] : NaN));

// ───────── statistics of returns ─────────
const rets = (c: S): S => c.map((v, i) => (i ? v / c[i - 1] - 1 : NaN));
const mean = (w: S) => w.reduce((a, b) => a + b, 0) / w.length;
const moment = (w: S, k: number) => {
  const m = mean(w),
    s = Math.sqrt(mean(w.map((v) => (v - m) ** 2)));
  return s > 0 ? mean(w.map((v) => ((v - m) / s) ** k)) : NaN;
};
export const rollingSharpe = (c: S, n: number, ppy: number) => rolling(rets(c), n, (w) => {
  const m = mean(w),
    s = Math.sqrt(w.reduce((a, v) => a + (v - m) ** 2, 0) / (w.length - 1));
  return s > 0 ? (m / s) * Math.sqrt(ppy) : NaN;
});
export const rollingSortino = (c: S, n: number, ppy: number) => rolling(rets(c), n, (w) => {
  const s = Math.sqrt(mean(w.map((v) => Math.min(0, v) ** 2)));
  return s > 0 ? (mean(w) / s) * Math.sqrt(ppy) : NaN;
});
export const rollingOmega = (c: S, n: number) => rolling(rets(c), n, (w) => {
  const g = w.reduce((a, v) => a + Math.max(0, v), 0),
    l = w.reduce((a, v) => a + Math.max(0, -v), 0);
  return l > 0 ? g / l : NaN;
});
export const rollingMaxDd = (c: S, n: number) => rolling(c, n, (w) => {
  let pk = -Infinity,
    dd = 0;
  for (const v of w) {
    pk = Math.max(pk, v);
    dd = Math.min(dd, v / pk - 1);
  }
  return 100 * dd;
});
/** Spearman rank correlation of price with time over n bars, −100…100 (ties share their average rank) */
export const spearman = (c: S, n: number) => rolling(c, n, (w) => {
  const idx = w.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const rank = new Array(n).fill(0);
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) rank[idx[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  const m = (n - 1) / 2;
  let sxy = 0,
    sxx = 0,
    syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (i - m) * (rank[i] - m);
    sxx += (i - m) ** 2;
    syy += (rank[i] - m) ** 2;
  }
  return syy > 0 ? (100 * sxy) / Math.sqrt(sxx * syy) : 0;
});
const autocorr1 = (c: S, n: number) => rolling(rets(c), n, (w) => {
  const m = mean(w);
  let a = 0,
    b = 0;
  for (let i = 0; i < w.length; i++) {
    b += (w[i] - m) ** 2;
    if (i) a += (w[i] - m) * (w[i - 1] - m);
  }
  return b > 0 ? a / b : NaN;
});

const P = (key: string, def: number, label?: string) => ({ key, def, label });
const N = (def: number) => [P('n', def)];
type St = StudyDef;
const ov = (id: string, name: string, category: string, params: St['params'], calc: St['calc'], extra: Partial<St> = {}): St => ({ id, name, pane: 'overlay', category, params, calc, ...extra });
const sb = (id: string, name: string, category: string, params: St['params'], calc: St['calc'], extra: Partial<St> = {}): St => ({ id, name, pane: 'sub', category, params, calc, ...extra });
const bands = (mid: S, w: S, k: number) => ({ upper: map2(mid, w, (m, x) => m + k * x), mid, lower: map2(mid, w, (m, x) => m - k * x) });
const KIND = ['day', 'week', 'month'] as const;
const kindOf = (x: number) => KIND[Math.max(0, Math.min(2, Math.round(x)))];
const delta = (d: D) => map2(d.vb, d.v, (b, v) => 2 * b - v);

export const EXTRA_STUDIES: StudyDef[] = [
  // moving averages
  ov('alma', 'ALMA', 'Moving averages', [P('n', 9), P('offset', 0.85), P('sigma', 6)], (d, p) => ({ alma: alma(d.c, int(p.n), p.offset, p.sigma) })),
  ov('kama', 'Kaufman Adaptive MA', 'Moving averages', [P('n', 10), P('fast', 2), P('slow', 30)], (d, p) => ({ kama: kama(d.c, int(p.n), p.fast, p.slow) })),
  ov('zlema', 'Zero-Lag EMA', 'Moving averages', N(20), (d, p) => ({ zlema: zlema(d.c, int(p.n)) })),
  ov('t3', 'T3', 'Moving averages', [P('n', 5), P('v', 0.7, 'volume factor')], (d, p) => ({ t3: t3(d.c, int(p.n), p.v) })),
  ov('smma', 'Smoothed MA (Wilder)', 'Moving averages', N(14), (d, p) => ({ smma: rma(d.c, int(p.n)) })),
  ov('trima', 'Triangular MA', 'Moving averages', N(20), (d, p) => ({ trima: trima(d.c, int(p.n)) })),
  ov('sinwma', 'Sine-Weighted MA', 'Moving averages', N(14), (d, p) => ({ sinwma: sineWma(d.c, int(p.n)) })),
  ov('lsma', 'Linear Regression MA', 'Moving averages', N(25), (d, p) => ({ lsma: linreg(d.c, int(p.n, 2)).value })),
  ov('medma', 'Moving Median', 'Moving averages', N(20), (d, p) => ({ medma: medianMa(d.c, int(p.n)) })),
  ov('mcg', 'McGinley Dynamic', 'Moving averages', N(14), (d, p) => ({ mcg: mcginley(d.c, int(p.n)) })),
  ov('evwma', 'Elastic Volume-Weighted MA', 'Moving averages', N(20), (d, p) => ({ evwma: evwma(d.c, d.v, int(p.n)) })),
  ov('frama', 'Fractal Adaptive MA', 'Moving averages', N(16), (d, p) => ({ frama: frama(d.h, d.l, int(p.n, 2)) })),
  ov('ssmooth', 'Super Smoother (Ehlers)', 'Moving averages', N(10), (d, p) => ({ ssmooth: superSmoother(d.c, Math.max(2, p.n)) })),
  ov('gmma', 'Guppy Multiple MA', 'Moving averages', [], (d) => Object.fromEntries([3, 5, 8, 10, 12, 15, 30, 35, 40, 45, 50, 60].map((n) => ['e' + n, ema(d.c, n)]))),
  ov('alligator', 'Alligator (Williams)', 'Trend', [], (d) => ({ jaw: shift(rma(hl2(d), 13), 8), teeth: shift(rma(hl2(d), 8), 5), lips: shift(rma(hl2(d), 5), 3) })),
  // bands and stops
  ov('maenv', 'MA Envelope', 'Volatility', [P('n', 20), P('pct', 1)], (d, p) => { const m = sma(d.c, int(p.n)); return bands(m, m, p.pct / 100); }),
  ov('starc', 'STARC Bands', 'Volatility', [P('n', 6), P('atr', 15), P('k', 2)], (d, p) => bands(sma(d.c, int(p.n)), atr(d.h, d.l, d.c, int(p.atr)), p.k)),
  ov('lrc', 'Linear Regression Bands', 'Volatility', [P('n', 50), P('k', 2)], (d, p) => { const r = linreg(d.c, int(p.n, 3)); return bands(r.value, r.se, p.k); }),
  ov('accbands', 'Acceleration Bands', 'Volatility', N(20), (d, p) => { const w = d.h.map((h, i) => (4 * (h - d.l[i])) / (h + d.l[i])); return { upper: sma(d.h.map((h, i) => h * (1 + w[i])), int(p.n)), mid: sma(d.c, int(p.n)), lower: sma(d.l.map((l, i) => l * (1 - w[i])), int(p.n)) }; }),
  ov('chand', 'Chandelier Exit', 'Trend', [P('n', 22), P('k', 3)], (d, p) => chandelier(d, int(p.n), p.k)),
  // levels
  ov('pivot', 'Pivot Points', 'Levels', [P('period', 0, '0 day · 1 week · 2 month'), P('type', 0, '0 classic · 1 Fibonacci · 2 Camarilla · 3 Woodie')], (d, p) => pivots(d, kindOf(p.period), Math.round(p.type)), { step: true }),
  ov('prevhl', 'Previous High / Low / Close', 'Levels', [P('period', 0, '0 day · 1 week · 2 month')], (d, p) => { const L = periodLevels(d, kindOf(p.period)); return { ph: L.ph, pl: L.pl, pc: L.pc }; }, { step: true }),
  ov('popen', 'Day / Week / Month Open', 'Levels', [], (d) => ({ day: periodLevels(d, 'day').open, week: periodLevels(d, 'week').open, month: periodLevels(d, 'month').open }), { step: true }),
  ov('orange', 'Opening Range', 'Levels', [P('min', 60, 'minutes from 00:00 UTC')], (d, p) => openingRange(d, p.min), { step: true }),
  ov('adrt', 'ADR Target', 'Levels', N(14), (d, p) => adrTargets(d, int(p.n)), { step: true }),
  ov('fract', 'Swing High / Low (fractals)', 'Levels', [P('k', 2, 'bars each side')], (d, p) => fractals(d.h, d.l, int(p.k)), { step: true }),
  ov('wvwap', 'VWAP (week, month, US session)', 'Volume', [P('period', 1, '0 day · 1 week · 2 month · 3 US cash open'), P('k', 3, 'bands up to ±σ')], (d, p) => vwapPeriod(d, p.period >= 2.5 ? 'cash' : kindOf(p.period), p.k)),
  ov('zz', 'Zig-Zag (repaints)', 'Trend', [P('pct', 2, 'reversal %')], (d, p) => {
    const o = nan(d.c.length);
    const z = zigzag(d.h, d.l, Math.max(0.01, p.pct) / 100);
    for (let k = 1; k < z.length; k++) for (let i = z[k - 1].i; i <= z[k].i; i++) o[i] = z[k].i === z[k - 1].i ? z[k].p : z[k - 1].p + ((z[k].p - z[k - 1].p) * (i - z[k - 1].i)) / (z[k].i - z[k - 1].i);
    return { zz: o };
  }),
  ov('cdl', 'Candlestick Patterns', 'Patterns', [], (d) => candlePatterns(d.o, d.h, d.l, d.c), { markers: true }),
  ov('fvg', 'Fair Value Gap (nearest open)', 'Patterns', [P('atr', 0, 'middle candle > k × ATR(14)')], (d, p) => {
    // per bar: edges of the most recent gap still open at that bar (causal: known from the close of its third candle)
    const n = d.c.length;
    const lo = nan(n), hi = nan(n), dir: S = new Array(n).fill(0);
    const g = fairValueGaps(d, { atr: atr(d.h, d.l, d.c, 14), atrMult: p.atr });
    for (const x of g) for (let i = x.i + 2; i < (x.end < 0 ? n : x.end); i++) [lo[i], hi[i], dir[i]] = [x.lo, x.hi, x.dir];
    return { lo, hi, dir: dir.map((v) => (v ? v : NaN)) };
  }, { step: true, hide: ['dir'] }),
  // oscillators
  sb('tsi', 'True Strength Index', 'Oscillators', [P('r', 25), P('s', 13), P('sig', 7)], (d, p) => tsi(d.c, int(p.r), int(p.s), int(p.sig))),
  sb('uo', 'Ultimate Oscillator', 'Oscillators', [P('a', 7), P('b', 14), P('c', 28)], (d, p) => ({ uo: ultimate(d.h, d.l, d.c, int(p.a), int(p.b), int(p.c)) }), { guides: [30, 70] }),
  sb('cmo', 'Chande Momentum', 'Oscillators', N(14), (d, p) => ({ cmo: cmo(d.c, int(p.n)) }), { guides: [-50, 50] }),
  sb('ao', 'Awesome Oscillator', 'Oscillators', [P('fast', 5), P('slow', 34)], (d, p) => ({ ao: awesome(d, int(p.fast), int(p.slow)) }), { hist: ['ao'] }),
  sb('ac', 'Accelerator Oscillator', 'Oscillators', [], (d) => { const a = awesome(d); return { ac: sub(a, sma(a, 5)) }; }, { hist: ['ac'] }),
  sb('ppo', 'PPO', 'Oscillators', [P('fast', 12), P('slow', 26), P('signal', 9)], (d, p) => ppo(d.c, int(p.fast), int(p.slow), int(p.signal))),
  sb('dpo', 'Detrended Price', 'Oscillators', N(20), (d, p) => ({ dpo: dpo(d.c, int(p.n)) })),
  sb('kst', 'Know Sure Thing', 'Oscillators', [P('sig', 9)], (d, p) => kst(d.c, int(p.sig))),
  sb('mass', 'Mass Index', 'Volatility', [P('n', 9), P('k', 25)], (d, p) => ({ mass: massIndex(d.h, d.l, int(p.n), int(p.k)) }), { guides: [26.5, 27] }),
  sb('rvig', 'Relative Vigor Index', 'Oscillators', N(10), (d, p) => rvi(d, int(p.n))),
  sb('crsi', 'Connors RSI', 'Oscillators', [P('n', 3), P('streak', 2), P('rank', 100)], (d, p) => ({ crsi: connorsRsi(d.c, int(p.n), int(p.streak), int(p.rank)) }), { guides: [10, 90] }),
  sb('stc', 'Schaff Trend Cycle', 'Oscillators', [P('fast', 23), P('slow', 50), P('n', 10)], (d, p) => ({ stc: schaff(d.c, int(p.fast), int(p.slow), int(p.n)) }), { guides: [25, 75] }),
  sb('kdj', 'KDJ', 'Oscillators', [P('n', 9), P('k', 3), P('d', 3)], (d, p) => kdj(d, int(p.n), int(p.k), int(p.d)), { guides: [20, 80] }),
  sb('smi', 'Stochastic Momentum Index', 'Oscillators', [P('n', 10), P('a', 3), P('b', 3)], (d, p) => smi(d, int(p.n), int(p.a), int(p.b)), { guides: [-40, 40] }),
  sb('lrsi', 'Laguerre RSI', 'Oscillators', [P('gamma', 0.5)], (d, p) => ({ lrsi: laguerreRsi(d.c, Math.max(0, Math.min(0.99, p.gamma))) }), { guides: [20, 80] }),
  sb('bop', 'Balance of Power', 'Oscillators', N(14), (d, p) => ({ bop: sma(d.c.map((c, i) => (d.h[i] > d.l[i] ? (c - d.o[i]) / (d.h[i] - d.l[i]) : 0)), int(p.n)) })),
  sb('chop', 'Choppiness Index', 'Trend', N(14), (d, p) => ({ chop: choppiness(d.h, d.l, d.c, int(p.n, 2)) }), { guides: [38.2, 61.8] }),
  sb('psy', 'Psychological Line', 'Oscillators', N(12), (d, p) => ({ psy: sma(d.c.map((c, i) => (i ? (c > d.c[i - 1] ? 100 : 0) : NaN)), int(p.n)) }), { guides: [25, 75] }),
  sb('tii', 'Trend Intensity', 'Trend', N(30), (d, p) => { const m = sma(d.c, int(p.n)); return { tii: sma(d.c.map((c, i) => (isNaN(m[i]) ? NaN : c > m[i] ? 100 : 0)), int(p.n)) }; }, { guides: [20, 80] }),
  sb('rwi', 'Random Walk Index', 'Trend', N(14), (d, p) => randomWalk(d, int(p.n, 2)), { guides: [1] }),
  sb('dss', 'DSS Bressert', 'Oscillators', [P('n', 10), P('s', 3)], (d, p) => ({ dss: dss(d, int(p.n), int(p.s)) }), { guides: [20, 80] }),
  sb('disp', 'Disparity Index', 'Oscillators', N(20), (d, p) => { const m = ema(d.c, int(p.n)); return { disp: map2(d.c, m, (c, x) => 100 * (c / x - 1)) }; }),
  sb('qstick', 'QStick', 'Oscillators', N(8), (d, p) => ({ qstick: sma(sub(d.c, d.o), int(p.n)) })),
  sb('cfo', 'Chande Forecast Oscillator', 'Oscillators', N(14), (d, p) => { const r = linreg(d.c, int(p.n, 2)).value; return { cfo: map2(d.c, r, (c, x) => (100 * (c - x)) / c) }; }),
  sb('rmi', 'Relative Momentum Index', 'Oscillators', [P('n', 20), P('m', 5)], (d, p) => ({ rmi: rmi(d.c, int(p.n), int(p.m)) }), { guides: [30, 70] }),
  sb('er', 'Efficiency Ratio (Kaufman)', 'Trend', N(10), (d, p) => ({ er: efficiency(d.c, int(p.n)) })),
  sb('pfe', 'Polarized Fractal Efficiency', 'Trend', [P('n', 10), P('s', 5)], (d, p) => ({ pfe: pfe(d.c, int(p.n), int(p.s)) })),
  sb('vhf', 'Vertical Horizontal Filter', 'Trend', N(28), (d, p) => ({ vhf: vhf(d.c, int(p.n)) })),
  sb('rvol_i', 'Relative Volatility Index', 'Volatility', N(14), (d, p) => ({ rvi: relVolIndex(d.c, int(p.n)) }), { guides: [40, 60] }),
  // volatility
  sb('bbw', 'Bollinger Bandwidth', 'Volatility', [P('n', 20), P('k', 2)], (d, p) => { const m = sma(d.c, int(p.n)), s = stdev(d.c, int(p.n)); return { bbw: map2(m, s, (a, b) => (200 * p.k * b) / a) }; }),
  sb('pctb', 'Bollinger %B', 'Volatility', [P('n', 20), P('k', 2)], (d, p) => { const m = sma(d.c, int(p.n)), s = stdev(d.c, int(p.n)); return { pctb: d.c.map((c, i) => (s[i] > 0 ? (c - m[i] + p.k * s[i]) / (2 * p.k * s[i]) : NaN)) }; }, { guides: [0, 1] }),
  sb('ttm', 'Squeeze (TTM)', 'Volatility', [P('n', 20), P('bb', 2), P('kc', 1.5)], (d, p) => squeeze(d, int(p.n), p.bb, p.kc)),
  sb('chvol', 'Chaikin Volatility', 'Volatility', [P('n', 10), P('r', 10)], (d, p) => { const e = ema(sub(d.h, d.l), int(p.n)), r = int(p.r); return { chvol: e.map((v, i) => (i >= r ? 100 * (v / e[i - r] - 1) : NaN)) }; }),
  sb('ulcer', 'Ulcer Index', 'Volatility', N(14), (d, p) => ({ ulcer: ulcer(d.c, int(p.n)) })),
  sb('natr', 'ATR %', 'Volatility', N(14), (d, p) => ({ natr: map2(atr(d.h, d.l, d.c, int(p.n)), d.c, (a, c) => (100 * a) / c) })),
  sb('park', 'Parkinson Volatility', 'Volatility', [P('n', 20), P('ppy', 365, 'bars per year')], (d, p) => ({ park: parkinson(d, int(p.n), p.ppy) })),
  sb('gkv', 'Garman-Klass Volatility', 'Volatility', [P('n', 20), P('ppy', 365, 'bars per year')], (d, p) => ({ gkv: garmanKlass(d, int(p.n), p.ppy) })),
  sb('sd', 'Standard Deviation', 'Volatility', N(20), (d, p) => ({ sd: stdev(d.c, int(p.n)) })),
  // volume
  sb('ad', 'Accumulation / Distribution', 'Volume', [], (d) => ({ ad: accDist(d) })),
  sb('cho', 'Chaikin Oscillator', 'Volume', [P('fast', 3), P('slow', 10)], (d, p) => { const a = accDist(d); return { cho: sub(ema(a, int(p.fast)), ema(a, int(p.slow))) }; }),
  sb('force', 'Force Index', 'Volume', N(13), (d, p) => ({ force: ema(map2(chg(d.c), d.v, (a, b) => a * b), int(p.n)) })),
  sb('nvi', 'Negative Volume Index', 'Volume', [], (d) => ({ nvi: volIndex(d.c, d.v, false) })),
  sb('pvi', 'Positive Volume Index', 'Volume', [], (d) => ({ pvi: volIndex(d.c, d.v, true) })),
  sb('pvt', 'Price Volume Trend', 'Volume', [], (d) => ({ pvt: cum(map2(rets(d.c), d.v, (a, b) => a * b)) })),
  sb('vroc', 'Volume Rate of Change', 'Volume', N(14), (d, p) => ({ vroc: d.v.map((v, i) => (i >= int(p.n) && d.v[i - int(p.n)] > 0 ? 100 * (v / d.v[i - int(p.n)] - 1) : NaN)) })),
  sb('relvol', 'Relative Volume', 'Volume', N(20), (d, p) => { const m = shift(sma(d.v, int(p.n)), 1); return { relvol: div(d.v, m) }; }, { hist: ['relvol'], guides: [1, 2] }),
  sb('vmacd', 'Volume-Weighted MACD', 'Volume', [P('fast', 12), P('slow', 26), P('signal', 9)], (d, p) => { const w = (n: number) => div(ema(map2(d.c, d.v, (a, b) => a * b), n), ema(d.v, n)); const line = sub(w(int(p.fast)), w(int(p.slow))); const signal = ema(line, int(p.signal)); return { line, signal, hist: sub(line, signal) }; }),
  sb('twiggs', 'Twiggs Money Flow', 'Volume', N(21), (d, p) => ({ twiggs: twiggs(d, int(p.n)) })),
  sb('vzo', 'Volume Zone Oscillator', 'Volume', N(14), (d, p) => ({ vzo: zone(d.c, d.v, int(p.n)) }), { guides: [-40, 40] }),
  sb('pzo', 'Price Zone Oscillator', 'Oscillators', N(14), (d, p) => ({ pzo: zone(d.c, d.c, int(p.n)) }), { guides: [-40, 40] }),
  sb('pvo', 'Volume Oscillator (PVO)', 'Volume', [P('fast', 12), P('slow', 26), P('signal', 9)], (d, p) => ppo(d.v, int(p.fast), int(p.slow), int(p.signal))),
  sb('weis', 'Weis Wave Volume', 'Volume', [P('pct', 0.5, 'reversal %')], (d, p) => ({ weis: weisWave(d.c, d.v, p.pct) }), { hist: ['weis'] }),
  // order flow
  sb('dpct', 'Delta %', 'Order flow', [], (d) => ({ dpct: map2(delta(d), d.v, (a, v) => (v > 0 ? (100 * a) / v : 0)) }), { hist: ['dpct'] }),
  sb('cvdd', 'CVD (resets daily)', 'Order flow', [], (d) => { let s = 0, cur = NaN; return { cvd: delta(d).map((x, i) => { const day = periodStart(d.t[i], 'day'); if (day !== cur) (cur = day), (s = 0); return (s += isNaN(x) ? 0 : x); }) }; }),
  sb('cvdrsi', 'CVD RSI', 'Order flow', N(14), (d, p) => ({ cvdrsi: rsi(cum(delta(d)), int(p.n)) }), { guides: [30, 70] }),
  sb('bsvol', 'Buy / Sell Volume', 'Order flow', [], (d) => ({ buy: d.vb, sell: map2(d.v, d.vb, (v, b) => -(v - b)) }), { hist: ['buy', 'sell'] }),
  sb('effort', 'Effort vs Result (volume per range)', 'Order flow', N(20), (d, p) => { const e = d.v.map((v, i) => (d.h[i] > d.l[i] ? v / (d.h[i] - d.l[i]) : NaN)); return { effort: e, ma: sma(e, int(p.n)) }; }, { hist: ['effort'] }),
  sb('dsum', 'Delta Sum', 'Order flow', N(10), (d, p) => ({ dsum: sum(delta(d), int(p.n)) }), { hist: ['dsum'] }),
  // statistics
  sb('r2', 'R² (trend fit)', 'Statistics', N(20), (d, p) => ({ r2: linreg(d.c, int(p.n, 3)).r2 })),
  sb('skew', 'Return Skewness', 'Statistics', N(50), (d, p) => ({ skew: rolling(rets(d.c), int(p.n, 3), (w) => moment(w, 3)) })),
  sb('kurt', 'Return Kurtosis (excess)', 'Statistics', N(50), (d, p) => ({ kurt: rolling(rets(d.c), int(p.n, 4), (w) => moment(w, 4) - 3) })),
  sb('acf1', 'Return Autocorrelation (lag 1)', 'Statistics', N(50), (d, p) => ({ acf1: autocorr1(d.c, int(p.n, 3)) })),
  sb('spear', 'Spearman Trend', 'Statistics', N(20), (d, p) => ({ spear: spearman(d.c, int(p.n, 3)) }), { guides: [-80, 80] }),
  sb('prank', 'Percent Rank', 'Statistics', N(100), (d, p) => ({ prank: percentRank(d.c, int(p.n)) })),
  sb('sharpe', 'Rolling Sharpe', 'Statistics', [P('n', 60), P('ppy', 365, 'bars per year')], (d, p) => ({ sharpe: rollingSharpe(d.c, int(p.n, 3), p.ppy) })),
  sb('sortino', 'Rolling Sortino', 'Statistics', [P('n', 60), P('ppy', 365, 'bars per year')], (d, p) => ({ sortino: rollingSortino(d.c, int(p.n, 3), p.ppy) })),
  sb('omega', 'Rolling Omega', 'Statistics', N(60), (d, p) => ({ omega: rollingOmega(d.c, int(p.n, 3)) }), { guides: [1] }),
  sb('maxdd', 'Rolling Max Drawdown %', 'Statistics', N(100), (d, p) => ({ maxdd: rollingMaxDd(d.c, int(p.n, 2)) })),
  sb('wmaosc', 'WMA Oscillator', 'Oscillators', [P('fast', 5), P('slow', 20)], (d, p) => ({ wmaosc: sub(wma(d.c, int(p.fast)), wma(d.c, int(p.slow))) }), { hist: ['wmaosc'] }),
];
