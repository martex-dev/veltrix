/** Volatility forecasting: GARCH(1,1) and EWMA, how well they did out of sample, and simulated price ranges. */
import { mean, quantile, rng, type S } from './stats';

export interface Garch {
  omega: number;
  alpha: number;
  beta: number;
  /** long-run variance per bar */
  lr: number;
  mu: number;
}

/** conditional variance of each return (known before it), and of the one after the last */
export function garchVar(r: S, g: Garch): number[] {
  const h = [g.lr];
  for (let i = 0; i < r.length; i++) h.push(g.omega + g.alpha * (r[i] - g.mu) ** 2 + g.beta * h[i]);
  return h;
}

/**
 * GARCH(1,1) by Gaussian likelihood with variance targeting (the long-run variance is the sample's),
 * searched over α and β by repeatedly refined grids. Needs about 250 returns to mean anything.
 */
export function garchFit(r: S): Garch | null {
  if (r.length < 50) return null;
  const mu = mean(r);
  const e2 = r.map((x) => (x - mu) ** 2);
  const lr = mean(e2);
  if (!(lr > 0)) return null;
  const nll = (a: number, b: number) => {
    const w = lr * (1 - a - b);
    let h = lr,
      s = 0;
    for (const e of e2) {
      s += Math.log(h) + e / h;
      h = w + a * e + b * h;
    }
    return s;
  };
  let best = { a: 0.05, b: 0.9, v: nll(0.05, 0.9) };
  let ca = 0.25,
    cb = 0.5,
    ra = 0.25,
    rb = 0.5;
  for (let pass = 0; pass < 7; pass++) {
    for (let i = -10; i <= 10; i++)
      for (let j = -10; j <= 10; j++) {
        const a = ca + (ra * i) / 10,
          b = cb + (rb * j) / 10;
        if (a < 0 || b < 0 || a + b > 0.9995) continue;
        const v = nll(a, b);
        if (v < best.v) best = { a, b, v };
      }
    ca = best.a;
    cb = best.b;
    ra *= 0.35;
    rb *= 0.35;
  }
  return { omega: lr * (1 - best.a - best.b), alpha: best.a, beta: best.b, lr, mu };
}

/** expected variance of each of the next `n` bars, given the variance of the next one */
export function garchAhead(g: Garch, h1: number, n: number): number[] {
  const p = g.alpha + g.beta;
  return Array.from({ length: n }, (_, k) => g.lr + Math.pow(p, k) * (h1 - g.lr));
}

/** exponentially weighted variance of each return before it happens, and of the one after the last (RiskMetrics λ = 0.94) */
export function ewmaVar(r: S, lambda = 0.94, seed = 20): number[] {
  const h = [mean(r.slice(0, seed).map((x) => x * x))];
  for (const x of r) h.push(lambda * h[h.length - 1] + (1 - lambda) * x * x);
  return h;
}

/** variance over the last n returns, known before each return */
export function windowVar(r: S, n: number): number[] {
  const out: number[] = [];
  let s = 0;
  for (let i = 0; i <= r.length; i++) {
    out.push(i >= n ? s / n : NaN);
    if (i < r.length) s += r[i] * r[i];
    if (i >= n) s -= r[i - n] ** 2;
  }
  return out;
}

/** QLIKE loss of variance forecasts against squared returns (lower is better); bars where any is missing are skipped by the caller */
export const qlike = (h: number, r: number) => Math.log(h) + (r * r) / h;

export interface ForecastScore {
  name: string;
  qlike: number;
  /** average of squared return ÷ forecast; 1 = unbiased, above 1 = volatility was underestimated */
  ratio: number;
}

/** fit on the first 60 % of the returns, score one-step forecasts on the rest */
export function scoreForecasts(r: S): { rows: ForecastScore[]; n: number } | null {
  const k = Math.floor(r.length * 0.6);
  const g = garchFit(r.slice(0, k));
  if (!g || r.length - k < 30) return null;
  const f: [string, number[]][] = [
    ['GARCH(1,1)', garchVar(r, g)],
    ['EWMA (λ 0.94)', ewmaVar(r)],
    ['30-bar average', windowVar(r, 30)],
    ['constant', r.map(() => g.lr)],
  ];
  return {
    n: r.length - k,
    rows: f
      .map(([name, h]) => {
        let q = 0,
          s = 0,
          n = 0;
        for (let i = k; i < r.length; i++) {
          if (!(h[i] > 0)) continue;
          q += qlike(h[i], r[i]);
          s += (r[i] * r[i]) / h[i];
          n++;
        }
        return { name, qlike: q / n, ratio: s / n };
      })
      .sort((a, b) => a.qlike - b.qlike),
  };
}

export interface Fan {
  /** quantiles of the simple return after 1…n bars, one array per requested quantile */
  q: number[][];
  probs: number[];
  /** final simple returns of all paths */
  final: number[];
}

/**
 * Filtered historical simulation: GARCH volatility with shocks drawn from the past standardised
 * returns, so fat tails and skew carry over. No drift: the past mean is taken out.
 */
export function simulate(r: S, g: Garch, n: number, paths = 2000, seed = 1, probs = [0.05, 0.25, 0.5, 0.75, 0.95]): Fan {
  const h = garchVar(r, g);
  const z = r.map((x, i) => (x - g.mu) / Math.sqrt(h[i]));
  const m = mean(z);
  const u = rng(seed);
  const at: Float64Array[] = Array.from({ length: n }, () => new Float64Array(paths));
  for (let p = 0; p < paths; p++) {
    let v = h[h.length - 1],
      s = 0;
    for (let k = 0; k < n; k++) {
      const e = (z[Math.floor(u() * z.length)] - m) * Math.sqrt(v);
      s += e;
      at[k][p] = Math.exp(s) - 1;
      v = g.omega + g.alpha * e * e + g.beta * v;
    }
  }
  return { probs, q: probs.map((q) => at.map((x) => quantile([...x], q))), final: [...at[n - 1]] };
}
