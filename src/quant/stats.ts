/** Statistics & risk metrics used by research, backtests and portfolio panels. */
export type S = number[];

export const mean = (x: S) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);

/** sample standard deviation (n−1) */
export function std(x: S): number {
  if (x.length < 2) return NaN;
  const m = mean(x);
  let s = 0;
  for (const v of x) s += (v - m) ** 2;
  return Math.sqrt(s / (x.length - 1));
}

export function skew(x: S): number {
  const n = x.length;
  if (n < 3) return NaN;
  const m = mean(x),
    s = std(x);
  let k = 0;
  for (const v of x) k += ((v - m) / s) ** 3;
  return (n / ((n - 1) * (n - 2))) * k;
}

/** excess kurtosis (sample, unbiased estimator) */
export function kurtosis(x: S): number {
  const n = x.length;
  if (n < 4) return NaN;
  const m = mean(x),
    s = std(x);
  let k = 0;
  for (const v of x) k += ((v - m) / s) ** 4;
  return ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * k - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
}

export function quantile(x: S, q: number): number {
  const s = x.filter((v) => isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos),
    hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function logReturns(p: S): S {
  const r: number[] = [];
  for (let i = 1; i < p.length; i++) r.push(Math.log(p[i] / p[i - 1]));
  return r;
}
export function simpleReturns(p: S): S {
  const r: number[] = [];
  for (let i = 1; i < p.length; i++) r.push(p[i] / p[i - 1] - 1);
  return r;
}

export function correlation(a: S, b: S): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return NaN;
  const ma = mean(a.slice(0, n)),
    mb = mean(b.slice(0, n));
  let sab = 0,
    sa = 0,
    sb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma,
      db = b[i] - mb;
    sab += da * db;
    sa += da * da;
    sb += db * db;
  }
  return sab / Math.sqrt(sa * sb);
}

export function covariance(a: S, b: S): number {
  const n = Math.min(a.length, b.length);
  const ma = mean(a.slice(0, n)),
    mb = mean(b.slice(0, n));
  let s = 0;
  for (let i = 0; i < n; i++) s += (a[i] - ma) * (b[i] - mb);
  return s / (n - 1);
}

/** OLS beta of asset vs benchmark returns */
export function beta(asset: S, bench: S) {
  return covariance(asset, bench) / covariance(bench, bench);
}

export function rollingCorrelation(a: S, b: S, n: number): S {
  const o: number[] = [];
  for (let i = 0; i < a.length; i++) o.push(i >= n - 1 ? correlation(a.slice(i - n + 1, i + 1), b.slice(i - n + 1, i + 1)) : NaN);
  return o;
}

export function correlationMatrix(series: S[]): number[][] {
  return series.map((a) => series.map((b) => correlation(a, b)));
}

export function autocorrelation(x: S, lag: number) {
  return correlation(x.slice(0, x.length - lag), x.slice(lag));
}

/** Hurst exponent via rescaled range over dyadic window sizes */
export function hurst(x: S): number {
  const n = x.length;
  if (n < 64) return NaN;
  const pts: [number, number][] = [];
  for (let w = 8; w <= n / 2; w *= 2) {
    const rs: number[] = [];
    for (let s = 0; s + w <= n; s += w) {
      const seg = x.slice(s, s + w);
      const m = mean(seg);
      let cum = 0,
        mx = -Infinity,
        mn = Infinity;
      for (const v of seg) {
        cum += v - m;
        mx = Math.max(mx, cum);
        mn = Math.min(mn, cum);
      }
      const sd = std(seg);
      if (sd > 0) rs.push((mx - mn) / sd);
    }
    if (rs.length) pts.push([Math.log(w), Math.log(mean(rs))]);
  }
  return olsSlope(pts);
}

function olsSlope(p: [number, number][]) {
  const n = p.length;
  if (n < 2) return NaN;
  const mx = mean(p.map((q) => q[0])),
    my = mean(p.map((q) => q[1]));
  let a = 0,
    b = 0;
  for (const [x, y] of p) {
    a += (x - mx) * (y - my);
    b += (x - mx) ** 2;
  }
  return a / b;
}

export function histogram(x: S, bins = 40) {
  const f = x.filter(isFinite);
  if (!f.length) return { edges: [], counts: [] };
  const lo = Math.min(...f),
    hi = Math.max(...f);
  const w = (hi - lo) / bins || 1;
  const counts = new Array(bins).fill(0);
  for (const v of f) counts[Math.min(bins - 1, Math.floor((v - lo) / w))]++;
  return { edges: counts.map((_, i) => lo + i * w), counts, width: w };
}

/** Historical VaR / CVaR (expected shortfall) at confidence `c`, returned as positive loss fractions */
export function historicalVaR(r: S, c = 0.95) {
  const q = quantile(r, 1 - c);
  const tail = r.filter((v) => v <= q);
  return { var: -q, cvar: -mean(tail) };
}

/** Parametric (Gaussian) VaR */
export function parametricVaR(r: S, c = 0.95) {
  const z = invNorm(c);
  return { var: -(mean(r) - z * std(r)), cvar: -(mean(r) - (std(r) * Math.exp(-0.5 * z * z)) / (Math.sqrt(2 * Math.PI) * (1 - c))) };
}

/** inverse normal CDF (Acklam) */
export function invNorm(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5,
    r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export interface DrawdownInfo {
  maxDD: number; // positive fraction
  maxDDDuration: number; // in samples
  series: S; // drawdown at each point (≤ 0)
}

export function drawdowns(equity: S): DrawdownInfo {
  let peak = -Infinity,
    maxDD = 0,
    dur = 0,
    maxDur = 0;
  const series: number[] = [];
  for (const e of equity) {
    if (e > peak) {
      peak = e;
      dur = 0;
    } else dur++;
    const dd = e / peak - 1;
    series.push(dd);
    if (-dd > maxDD) maxDD = -dd;
    if (dur > maxDur) maxDur = dur;
  }
  return { maxDD, maxDDDuration: maxDur, series };
}

export interface PerfMetrics {
  totalReturn: number;
  cagr: number;
  volAnn: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  maxDD: number;
  maxDDDuration: number;
  var95: number;
  cvar95: number;
  skew: number;
  kurtosis: number;
  bestPeriod: number;
  worstPeriod: number;
  periods: number;
}

/**
 * Metrics from an equity curve sampled at a fixed period. `periodsPerYear`
 * annualises (365 for daily crypto, 8760 for hourly...). Sharpe uses
 * excess returns over `rf` (annual) and sample std; Sortino uses downside
 * deviation relative to the per-period rf (target), over all periods.
 */
export function perfMetrics(equity: S, periodsPerYear: number, rf = 0): PerfMetrics {
  const r = simpleReturns(equity);
  const rfp = rf / periodsPerYear;
  const ex = r.map((v) => v - rfp);
  const sd = std(r);
  const down = Math.sqrt(mean(ex.map((v) => Math.min(0, v) ** 2)));
  const total = equity[equity.length - 1] / equity[0] - 1;
  const years = r.length / periodsPerYear;
  const cagr = years > 0 ? Math.pow(1 + total, 1 / years) - 1 : NaN;
  const dd = drawdowns(equity);
  const v = historicalVaR(r, 0.95);
  return {
    totalReturn: total,
    cagr,
    volAnn: sd * Math.sqrt(periodsPerYear),
    sharpe: (mean(ex) / sd) * Math.sqrt(periodsPerYear),
    sortino: down > 0 ? (mean(ex) / down) * Math.sqrt(periodsPerYear) : NaN,
    calmar: dd.maxDD > 0 ? cagr / dd.maxDD : NaN,
    maxDD: dd.maxDD,
    maxDDDuration: dd.maxDDDuration,
    var95: v.var,
    cvar95: v.cvar,
    skew: skew(r),
    kurtosis: kurtosis(r),
    bestPeriod: Math.max(...r),
    worstPeriod: Math.min(...r),
    periods: r.length,
  };
}

/** realised volatility estimators on OHLC (annualised) */
export function parkinsonVol(h: S, l: S, ppy: number) {
  const s = mean(h.map((x, i) => Math.log(x / l[i]) ** 2));
  return Math.sqrt(s / (4 * Math.log(2))) * Math.sqrt(ppy);
}
export function garmanKlassVol(o: S, h: S, l: S, c: S, ppy: number) {
  const s = mean(h.map((x, i) => 0.5 * Math.log(x / l[i]) ** 2 - (2 * Math.log(2) - 1) * Math.log(c[i] / o[i]) ** 2));
  return Math.sqrt(s) * Math.sqrt(ppy);
}

/** seeded PRNG (mulberry32) for deterministic Monte Carlo */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
