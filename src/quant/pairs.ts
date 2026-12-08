/** Pairs: hedge ratio, cointegration test, mean-reversion speed and a spread back-test. */
import { ols } from './linalg';
import { mean, std, type S } from './stats';

export interface AdfResult {
  t: number;
  gamma: number;
  lags: number;
  n: number;
}

/**
 * Augmented Dickey–Fuller regression without a constant (for residuals, whose mean is zero):
 * Δe(t) = γ·e(t−1) + Σ φᵢ·Δe(t−i). A strongly negative t of γ speaks for mean reversion.
 */
export function adf(e: S, lags = Math.floor(Math.cbrt(e.length - 1))): AdfResult | null {
  const d = e.slice(1).map((v, i) => v - e[i]);
  const y: number[] = [],
    X: number[][] = [];
  for (let t = lags; t < d.length; t++) {
    y.push(d[t]);
    X.push([e[t], ...Array.from({ length: lags }, (_, i) => d[t - 1 - i])]);
  }
  const r = ols(y, X);
  return r && isFinite(r.t[0]) ? { t: r.t[0], gamma: r.b[0], lags, n: y.length } : null;
}

/** Engle–Granger critical values for two series with a constant (MacKinnon, large samples) */
export const EG_CRIT = { p1: -3.9, p5: -3.34, p10: -3.04 };
export const egVerdict = (t: number) => (t <= EG_CRIT.p1 ? 'cointegrated (1% level)' : t <= EG_CRIT.p5 ? 'cointegrated (5% level)' : t <= EG_CRIT.p10 ? 'weak evidence (10% level)' : 'no evidence of cointegration');

export interface PairFit {
  alpha: number;
  beta: number;
  r2: number;
  spread: number[];
  adf: AdfResult | null;
  /** bars for a deviation to halve (AR(1) on the spread); Infinity when it does not revert */
  halfLife: number;
}

/** log price of A on log price of B over the whole sample */
export function fitPair(a: S, b: S): PairFit | null {
  const la = a.map(Math.log),
    lb = b.map(Math.log);
  const r = ols(la, lb.map((x) => [1, x]));
  if (!r) return null;
  const e = r.resid;
  const ar = ols(e.slice(1), e.slice(0, -1).map((x) => [x]));
  const phi = ar ? ar.b[0] : 1;
  return { alpha: r.b[0], beta: r.b[1], r2: r.r2, spread: e, adf: adf(e), halfLife: phi > 0 && phi < 1 ? -Math.LN2 / Math.log(phi) : phi <= 0 ? 0 : Infinity };
}

export interface PairSignal {
  /** hedge ratio, spread z-score, both from the `window` bars before and including this one; NaN before that */
  beta: number[];
  z: number[];
}

/** rolling hedge ratio and z-score of the newest bar within its own window */
export function rollingPair(a: S, b: S, window: number): PairSignal {
  const la = a.map(Math.log),
    lb = b.map(Math.log);
  const beta: number[] = [],
    z: number[] = [];
  for (let i = 0; i < a.length; i++) {
    if (i + 1 < window) {
      beta.push(NaN);
      z.push(NaN);
      continue;
    }
    const x = lb.slice(i + 1 - window, i + 1),
      y = la.slice(i + 1 - window, i + 1);
    const mx = mean(x),
      my = mean(y);
    let sxy = 0,
      sxx = 0;
    for (let k = 0; k < window; k++) {
      sxy += (x[k] - mx) * (y[k] - my);
      sxx += (x[k] - mx) ** 2;
    }
    const be = sxx > 0 ? sxy / sxx : NaN;
    const e = y.map((v, k) => v - my - be * (x[k] - mx));
    beta.push(be);
    z.push(e[window - 1] / std(e));
  }
  return { beta, z };
}

export interface PairTrade {
  in: number;
  out: number;
  dir: 1 | -1;
  /** return on the capital put to work, after costs */
  ret: number;
  why: 'exit' | 'stop' | 'end';
}
export interface PairBacktest extends PairSignal {
  equity: number[];
  pos: number[];
  trades: PairTrade[];
}

/**
 * Trade the spread: short it at z ≥ entry, long at z ≤ −entry, out when |z| ≤ exit or (with `stop`
 * > 0) beyond ±stop. Decided from data up to a bar's close and filled at that close; after a
 * stop no new trade until |z| is back under the exit. Capital is split 1 : |β| between the legs at
 * entry. `cost` is the fee plus slippage per unit traded, as a fraction, paid on both legs both ways.
 */
export function pairBacktest(a: S, b: S, o: { window: number; entry: number; exit: number; stop: number; cost: number }): PairBacktest {
  const sig = rollingPair(a, b, o.window);
  const equity = [1],
    pos = [0],
    trades: PairTrade[] = [];
  let cur: { dir: 1 | -1; in: number; be: number; base: number } | null = null;
  let want: 0 | 1 | -1 = 0,
    why: PairTrade['why'] = 'exit',
    barred = false;
  let eq = 1;
  const value = (i: number) => {
    const { dir, in: k, be, base } = cur!;
    const g = 1 + Math.abs(be);
    return base * (1 + (dir * ((a[i] / a[k] - 1) - be * (b[i] / b[k] - 1))) / g);
  };
  const close = (i: number, reason: PairTrade['why']) => {
    const v = value(i) * (1 - o.cost);
    trades.push({ in: cur!.in, out: i, dir: cur!.dir, ret: v / (cur!.base / (1 - o.cost)) - 1, why: reason });
    eq = v;
    cur = null;
  };
  // want = the position decided on the previous close, taken at that close's price
  for (let i = 0; i < a.length; i++) {
    const z = sig.z[i];
    if (i > 0) {
      equity.push(cur ? value(i) : eq);
      pos.push(cur ? cur.dir : 0);
    }
    if (isFinite(z)) {
      if (Math.abs(z) <= o.exit) barred = false;
      want = cur ? cur.dir : 0;
      if (cur) {
        if (cur.dir * z >= -o.exit) ((want = 0), (why = 'exit'));
        else if (o.stop > 0 && -cur.dir * z >= o.stop) ((want = 0), (why = 'stop'), (barred = true));
      } else if (!barred && Math.abs(z) >= o.entry && !(o.stop > 0 && Math.abs(z) >= o.stop)) want = z > 0 ? -1 : 1;
      if (cur && want === 0) {
        close(i, why);
        equity[i] = eq;
      } else if (!cur && want !== 0 && i < a.length - 1) {
        eq *= 1 - o.cost;
        cur = { dir: want, in: i, be: sig.beta[i], base: eq };
        equity[i] = eq;
      }
    }
  }
  if (cur) {
    close(a.length - 1, 'end');
    equity[a.length - 1] = eq;
  }
  return { ...sig, equity, pos, trades };
}
