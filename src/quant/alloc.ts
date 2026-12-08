/** Long-only portfolio weights: equal, minimum variance, best Sharpe ratio, risk parity; tested out of sample. */
import { covariance, mean, std, type S } from './stats';
import { eigenSym, type Mat } from './linalg';

export type Method = 'equal' | 'minvar' | 'sharpe' | 'riskparity';
export const METHODS: Record<Method, string> = { equal: 'Equal weights', minvar: 'Minimum variance', sharpe: 'Best past Sharpe', riskparity: 'Risk parity' };

export const covMatrix = (r: S[]): Mat => r.map((a) => r.map((b) => covariance(a, b)));

const quad = (w: number[], M: Mat) => w.reduce((s, wi, i) => s + wi * M[i].reduce((q, m, j) => q + m * w[j], 0), 0);
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

/** closest point with non-negative entries that add up to 1 */
export function toSimplex(v: number[]): number[] {
  const u = [...v].sort((a, b) => b - a);
  let c = 0,
    th = 0;
  for (let i = 0; i < u.length; i++) {
    c += u[i];
    const t = (c - 1) / (i + 1);
    if (u[i] - t > 0) th = t;
  }
  return v.map((x) => Math.max(0, x - th));
}

/** weights ≥ 0 adding up to 1 that minimise variance − lambda × expected return */
export function meanVariance(mu: number[], M: Mat, lambda: number, iters = 600): number[] {
  const n = mu.length;
  // step size from the largest eigenvalue bound (largest absolute row sum)
  const L = 2 * Math.max(...M.map((r) => r.reduce((s, x) => s + Math.abs(x), 0))) || 1;
  let w = new Array<number>(n).fill(1 / n),
    y = w,
    t = 1;
  for (let k = 0; k < iters; k++) {
    const next = toSimplex(y.map((x, i) => x - (2 * dot(M[i], y) - lambda * mu[i]) / L));
    const t2 = (1 + Math.sqrt(1 + 4 * t * t)) / 2;
    y = next.map((x, i) => x + ((t - 1) / t2) * (x - w[i]));
    if (next.every((x, i) => Math.abs(x - w[i]) < 1e-9) && k > 5) return next;
    w = next;
    t = t2;
  }
  return w;
}

/** weights whose contributions to the risk are all equal */
export function riskParity(M: Mat, iters = 500): number[] {
  const n = M.length;
  let w = M.map((r, i) => 1 / Math.sqrt(r[i] || 1));
  for (let k = 0; k < iters; k++) {
    let move = 0;
    // one variable at a time: Mii·wi² + (Σ others)·wi − 1 = 0 (scaled to 1 at the end)
    for (let i = 0; i < n; i++) {
      const b = dot(M[i], w) - M[i][i] * w[i];
      const x = (-b + Math.sqrt(b * b + 4 * M[i][i])) / (2 * M[i][i]);
      move = Math.max(move, Math.abs(x - w[i]) / (x || 1));
      w[i] = x;
    }
    if (move < 1e-10) break;
  }
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / s);
}

/** share of the portfolio's variance that comes from each holding */
export function riskShares(w: number[], M: Mat): number[] {
  const v = quad(w, M);
  return w.map((x, i) => (x * dot(M[i], w)) / v);
}

export interface FrontierPoint {
  w: number[];
  ret: number;
  vol: number;
}

/** from the least variance to the highest past return; returns and volatilities are per bar */
export function frontier(r: S[], points = 30): FrontierPoint[] {
  const mu = r.map(mean),
    M = covMatrix(r);
  const scale = Math.max(...M.map((m, i) => m[i])) / (Math.max(...mu.map(Math.abs)) || 1);
  const out: FrontierPoint[] = [];
  for (let k = 0; k <= points; k++) {
    const lambda = k === 0 ? 0 : scale * Math.pow(10, -2 + (5 * (k - 1)) / (points - 1));
    const w = meanVariance(mu, M, lambda);
    const p = { w, ret: dot(w, mu), vol: Math.sqrt(quad(w, M)) };
    if (!out.length || p.ret > out[out.length - 1].ret + 1e-12) out.push(p);
  }
  return out;
}

export function weights(method: Method, r: S[]): number[] {
  if (method === 'equal') return r.map(() => 1 / r.length);
  const M = covMatrix(r);
  if (method === 'minvar') return meanVariance(r.map(mean), M, 0);
  if (method === 'riskparity') return riskParity(M);
  return frontier(r).reduce((a, b) => (b.ret / b.vol > a.ret / a.vol ? b : a)).w;
}

export interface AllocTest {
  /** index of the first bar held */
  from: number;
  equity: number[];
  turnover: number;
  last: number[];
}

/**
 * Walk forward: every `every` bars compute weights from the `window` bars before, hold them (letting
 * them drift) and pay `cost` per unit of turnover at each rebalance. Nothing from the future is used.
 */
export function allocTest(method: Method, r: S[], window: number, every: number, cost: number): AllocTest {
  const n = r[0].length;
  const equity: number[] = [1];
  let eq = 1,
    w = r.map(() => 0),
    turn = 0,
    target = w;
  for (let i = window; i < n; i++) {
    if ((i - window) % every === 0) {
      target = weights(method, r.map((x) => x.slice(i - window, i)));
      const d = target.reduce((s, x, k) => s + Math.abs(x - w[k]), 0);
      turn += d;
      eq *= 1 - d * cost;
      w = target;
    }
    const g = w.map((x, k) => x * (1 + r[k][i]));
    const s = g.reduce((a, b) => a + b, 0);
    eq *= s;
    w = g.map((x) => x / s);
    equity.push(eq);
  }
  return { from: window, equity, turnover: turn, last: target };
}

/** principal components of the correlation matrix: share of the variance and loadings */
export function pca(r: S[]): { share: number[]; loadings: Mat } {
  const z = r.map((x) => {
    const m = mean(x),
      s = std(x);
    return x.map((v) => (v - m) / s);
  });
  const e = eigenSym(covMatrix(z));
  const tot = e.values.reduce((a, b) => a + Math.max(0, b), 0);
  return { share: e.values.map((v) => Math.max(0, v) / tot), loadings: e.vectors };
}

/** volatility of a set of weights */
export const portVol = (w: number[], M: Mat) => Math.sqrt(quad(w, M));
