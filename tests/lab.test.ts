import { describe, expect, it } from 'vitest';
import { distQuantile, forwardVol, impliedDistribution, probAbove, rollingVol, smoothSmile, volCone } from '../src/options/volatility';
import { black76, ncdf } from '../src/options/blackscholes';
import { eigenSym, ols, solve } from '../src/quant/linalg';
import { adf, egVerdict, fitPair, pairBacktest, rollingPair } from '../src/quant/pairs';
import { ewmaVar, garchAhead, garchFit, garchVar, scoreForecasts, simulate, windowVar } from '../src/quant/garch';
import { allocTest, covMatrix, frontier, meanVariance, pca, riskParity, riskShares, toSimplex, weights } from '../src/quant/alloc';
import { eventStudy } from '../src/quant/eventStudy';
import { invNorm, mean, rng, std } from '../src/quant/stats';

const normals = (n: number, seed: number) => {
  const u = rng(seed);
  return Array.from({ length: n }, () => invNorm(Math.min(1 - 1e-9, Math.max(1e-9, u()))));
};

describe('implied distribution', () => {
  const F = 50_000,
    T = 30 / 365;
  const strikes = Array.from({ length: 41 }, (_, i) => 30_000 + i * 1000);
  it('a flat smile gives the lognormal distribution', () => {
    const d = impliedDistribution(strikes.map((strike) => ({ strike, iv: 0.6 })), F, T)!;
    expect(d.bad).toBeLessThan(1e-3);
    expect(d.mean / F).toBeCloseTo(1, 2);
    const sd = 0.6 * Math.sqrt(T);
    for (const K of [40_000, 50_000, 62_000]) expect(probAbove(d, K)).toBeCloseTo(ncdf((Math.log(F / K) - sd * sd / 2) / sd), 2);
    expect(distQuantile(d, 0.5)).toBeCloseTo(F * Math.exp(-sd * sd / 2), -3);
  });
  it('higher IV for low strikes fattens the lower tail', () => {
    const flat = impliedDistribution(strikes.map((strike) => ({ strike, iv: 0.6 })), F, T)!;
    const skew = impliedDistribution(strikes.map((strike) => ({ strike, iv: 0.6 - 0.5 * Math.log(strike / F) })), F, T)!;
    expect(1 - probAbove(skew, 35_000)).toBeGreaterThan(1 - probAbove(flat, 35_000));
    expect(skew.mean / F).toBeCloseTo(1, 1);
  });
  it('has one smooth hump when strikes are unevenly spaced and the skew is steep', () => {
    const uneven = [22, 25, 28, 30, 32, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 44.5, 45, 45.5, 46, 46.5, 47, 47.5, 48, 48.5, 49, 50, 51, 52, 53, 54, 55, 56, 58, 60, 65, 70].map((x) => x * 1000);
    const f = 47_800,
      t = 10 / 365;
    const d = impliedDistribution(uneven.map((strike) => ({ strike, iv: 0.75 - 0.45 * Math.log(strike / f) + 0.5 * Math.log(strike / f) ** 2 })), f, t)!;
    let turns = 0;
    for (let i = 2; i < d.pdf.length; i++) if ((d.pdf[i] - d.pdf[i - 1]) * (d.pdf[i - 1] - d.pdf[i - 2]) < 0 && d.pdf[i] > 0.02 * Math.max(...d.pdf)) turns++;
    expect(turns).toBeLessThanOrEqual(1);
    expect(d.bad).toBeLessThan(0.005);
  });
  it('too few strikes give nothing', () => expect(impliedDistribution([{ strike: 1, iv: 1 }], 1, 1)).toBeNull());
  it('the smoothed smile follows a parabola exactly and stays flat outside', () => {
    const s = smoothSmile(Array.from({ length: 21 }, (_, i) => ({ k: -1 + i / 10, iv: 0.5 + 0.2 * (-1 + i / 10) ** 2 })), 0.2);
    expect(s(0.33)).toBeCloseTo(0.5 + 0.2 * 0.33 ** 2, 3);
    expect(s(9)).toBeCloseTo(s(12), 10);
  });
});

describe('volatility cone', () => {
  const r = normals(800, 3).map((z) => z * 0.03);
  it('windows are measured on past returns only and annualised over 365 days', () => {
    const v = rollingVol(r, 30);
    expect(v[28]).toBeNaN();
    expect(v[100]).toBeCloseTo(std(r.slice(71, 101)) * Math.sqrt(365), 12);
    expect(forwardVol(r, 30)[70]).toBeCloseTo(v[100], 12);
    expect(forwardVol(r, 30)[r.length - 1]).toBeNaN();
  });
  it('is narrower for longer horizons and leaves out horizons without enough data', () => {
    const c = volCone(r);
    expect(c.map((x) => x.days)).toEqual([7, 14, 30, 60, 90, 180]);
    expect(c[5].max - c[5].min).toBeLessThan(c[0].max - c[0].min);
    for (const x of c) expect([x.min, x.q10, x.q25, x.med, x.q75, x.q90, x.max]).toEqual([x.min, x.q10, x.q25, x.med, x.q75, x.q90, x.max].sort((p, q) => p - q));
    expect(volCone(r.slice(0, 50)).map((x) => x.days)).toEqual([7, 14]);
  });
});

describe('linear algebra', () => {
  it('solves and reports singular systems', () => {
    expect(solve([[0, 2], [3, 1]], [4, 5])).toEqual([1, 2]);
    expect(solve([[1, 2], [2, 4]], [1, 2])).toBeNull();
  });
  it('regression: coefficients, standard errors and R²', () => {
    // worked example: y = 1, 3, 2, 5 on x = 1…4 → b = 1.1, a = 0, s² = 1.35, se(b) = √(1.35/5)
    const r = ols([1, 3, 2, 5], [[1, 1], [1, 2], [1, 3], [1, 4]])!;
    expect(r.b[0]).toBeCloseTo(0);
    expect(r.b[1]).toBeCloseTo(1.1);
    expect(r.se[1]).toBeCloseTo(Math.sqrt(1.35 / 5));
    expect(r.r2).toBeCloseTo(1 - 2.7 / 8.75);
  });
  it('eigenvalues and vectors of a symmetric matrix', () => {
    const e = eigenSym([[2, 1], [1, 2]]);
    expect(e.values[0]).toBeCloseTo(3);
    expect(e.values[1]).toBeCloseTo(1);
    expect(Math.abs(e.vectors[0][0] - e.vectors[0][1])).toBeLessThan(1e-9);
  });
});

describe('pairs', () => {
  const n = 600;
  const zB = normals(n, 11),
    zE = normals(n, 12);
  const lb = zB.map(((s) => (z: number) => (s += 0.01 * z))(Math.log(100)));
  let e = 0;
  const ou = zE.map((z) => (e = 0.9 * e + 0.01 * z));
  const B = lb.map(Math.exp),
    A = lb.map((x, i) => Math.exp(0.5 + 1.5 * x + ou[i]));
  it('recovers the hedge ratio and finds the pair cointegrated, with the right half-life', () => {
    const f = fitPair(A, B)!;
    expect(f.beta).toBeCloseTo(1.5, 1);
    expect(f.adf!.t).toBeLessThan(-3.9);
    expect(egVerdict(f.adf!.t)).toContain('1%');
    expect(f.halfLife).toBeGreaterThan(3.5);
    expect(f.halfLife).toBeLessThan(11); // −ln 2 / ln 0.9 = 6.6
  });
  it('rarely finds independent random walks cointegrated', () => {
    let hits = 0;
    for (let s = 0; s < 40; s++) {
      const w = (seed: number) => normals(400, seed).map(((a) => (z: number) => Math.exp((a += 0.01 * z)))(0));
      if (fitPair(w(100 + s), w(900 + s))!.adf!.t <= -3.34) hits++;
    }
    expect(hits).toBeLessThanOrEqual(6); // 5 % of 40 expected
  });
  it('the rolling z-score uses only its own window', () => {
    const r = rollingPair(A, B, 60);
    const cut = rollingPair(A.slice(0, 200), B.slice(0, 200), 60);
    expect(r.z.slice(0, 200)).toEqual(cut.z);
    expect(r.z[58]).toBeNaN();
  });
  it('the back-test earns on a reverting pair, less with costs, and its trades explain the equity', () => {
    const o = { window: 60, entry: 1.5, exit: 0.2, stop: 0, cost: 0 };
    const free = pairBacktest(A, B, o),
      paid = pairBacktest(A, B, { ...o, cost: 0.001 });
    expect(free.trades.length).toBeGreaterThan(5);
    expect(free.equity[n - 1]).toBeGreaterThan(1);
    expect(paid.equity[n - 1]).toBeLessThan(free.equity[n - 1]);
    for (const t of [free, paid]) {
      expect(t.equity).toHaveLength(n);
      expect(t.trades.reduce((p, x) => p * (1 + x.ret), 1)).toBeCloseTo(t.equity[n - 1], 10);
    }
    for (const t of free.trades) expect(t.dir).toBe(free.z[t.in] > 0 ? -1 : 1);
  });
  it('past decisions do not change when data is added', () => {
    const o = { window: 60, entry: 1.5, exit: 0.2, stop: 3, cost: 0.0005 };
    const k = (x: ReturnType<typeof pairBacktest>) => x.trades.filter((t) => t.why !== 'end' && t.out < 300);
    expect(k(pairBacktest(A, B, o))).toEqual(k(pairBacktest(A.slice(0, 400), B.slice(0, 400), o)));
  });
  it('ADF of white noise is far below the critical value', () => expect(adf(normals(300, 5))!.t).toBeLessThan(-5));
});

describe('volatility forecasts', () => {
  const g0 = { omega: 1e-5, alpha: 0.1, beta: 0.85, lr: 2e-4, mu: 0 };
  let h = g0.lr;
  const r = normals(4000, 21).map((z) => {
    const x = Math.sqrt(h) * z;
    h = g0.omega + g0.alpha * x * x + g0.beta * h;
    return x;
  });
  const g = garchFit(r)!;
  it('recovers the parameters that made the data', () => {
    expect(g.alpha).toBeGreaterThan(0.06);
    expect(g.alpha).toBeLessThan(0.15);
    expect(g.beta).toBeGreaterThan(0.77);
    expect(g.beta).toBeLessThan(0.92);
  });
  it('forecasts move towards the long-run variance', () => {
    const f = garchAhead(g, g.lr * 4, 500);
    expect(f[0]).toBe(g.lr * 4);
    expect(f[499]).toBeCloseTo(g.lr, 5);
    expect(garchAhead(g, g.lr, 3)[2]).toBeCloseTo(g.lr, 12);
  });
  it('variance of a bar never uses that bar', () => {
    const a = [...r.slice(0, 300)],
      b = [...a];
    b[299] = 1;
    expect(garchVar(a, g)[299]).toBe(garchVar(b, g)[299]);
    expect(ewmaVar(a)[299]).toBe(ewmaVar(b)[299]);
    expect(windowVar(a, 30)[299]).toBeCloseTo(windowVar(b, 30)[299], 15);
    expect(windowVar([1, 2, 3], 2)).toEqual([NaN, NaN, 2.5, 6.5]);
  });
  it('GARCH scores best on GARCH data', () => {
    const s = scoreForecasts(r)!;
    expect(s.rows[0].name).toContain('GARCH');
    expect(s.rows[0].ratio).toBeCloseTo(1, 0);
  });
  it('simulated ranges widen with time, are centred, and repeat for a seed', () => {
    const f = simulate(r, g, 20, 1500, 7);
    const width = f.q[4].map((x, i) => x - f.q[0][i]);
    expect(width[19]).toBeGreaterThan(width[0] * 3);
    expect(Math.abs(f.q[2][19])).toBeLessThan(0.01);
    expect(simulate(r, g, 20, 1500, 7).final).toEqual(f.final);
  });
  it('needs enough data', () => expect(garchFit(r.slice(0, 40))).toBeNull());
});

describe('portfolio weights', () => {
  const z = [1, 2, 3].map((s) => normals(700, 30 + s));
  const r = [z[0].map((x) => 0.01 * x), z[1].map((x, i) => 0.02 * (0.5 * z[0][i] + x)), z[2].map((x) => 0.04 * x + 0.004)];
  const M = covMatrix(r);
  it('projection onto weights that add up to 1', () => {
    expect(toSimplex([0.2, 0.3, 0.5])).toEqual([0.2, 0.3, 0.5]);
    expect(toSimplex([2, 0, -1])).toEqual([1, 0, 0]);
  });
  it('minimum variance of two uncorrelated assets is inverse to their variances', () => {
    const w = meanVariance([0, 0], [[1, 0], [0, 4]], 0);
    expect(w[0]).toBeCloseTo(0.8, 5);
  });
  it('nothing on the simplex has less variance', () => {
    const w = weights('minvar', r);
    const v = (q: number[]) => q.reduce((s, a, i) => s + q.reduce((t, b, j) => t + a * b * M[i][j], 0), 0);
    const u = rng(9);
    for (let k = 0; k < 500; k++) {
      const q = [u(), u(), u()];
      const s = q[0] + q[1] + q[2];
      expect(v(w)).toBeLessThanOrEqual(v(q.map((x) => x / s)) + 1e-12);
    }
  });
  it('risk parity spreads the risk evenly', () => riskShares(riskParity(M), M).forEach((x) => expect(x).toBeCloseTo(1 / 3, 6)));
  it('the frontier rises in both return and risk', () => {
    const f = frontier(r);
    for (let i = 1; i < f.length; i++) {
      expect(f[i].ret).toBeGreaterThan(f[i - 1].ret);
      expect(f[i].vol).toBeGreaterThanOrEqual(f[i - 1].vol - 1e-9);
    }
    expect(f[f.length - 1].w[2]).toBeGreaterThan(0.95);
  });
  it('walk-forward uses past data only; costs lower the result', () => {
    const a = allocTest('minvar', r, 100, 20, 0),
      b = allocTest('minvar', r.map((x) => x.slice(0, 400)), 100, 20, 0);
    expect(a.equity.slice(0, 301)).toEqual(b.equity);
    expect(allocTest('minvar', r, 100, 20, 0.01).equity.at(-1)!).toBeLessThan(a.equity.at(-1)!);
    const one = allocTest('equal', [r[0]], 100, 20, 0);
    expect(one.equity.at(-1)!).toBeCloseTo(r[0].slice(100).reduce((p, x) => p * (1 + x), 1), 10);
  });
  it('principal components: one common factor takes most of the variance', () => {
    const c = normals(500, 77);
    const p = pca([41, 42, 43, 44].map((s) => normals(500, s).map((x, i) => c[i] + 0.3 * x)));
    expect(p.share[0]).toBeGreaterThan(0.85);
    expect(p.share.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    p.loadings[0].forEach((x) => expect(x).toBeCloseTo(0.5, 1));
  });
});

describe('event study', () => {
  const close = [100, 110, 121, 100, 90, 99, 108.9, 100];
  it('averages the moves after each event against all bars', () => {
    const r = eventStudy(close, [1, 0, 0, 0, 1, 0, 0, 0], 2);
    expect(r.at).toEqual([0, 4]);
    expect(r.rows[0].mean).toBeCloseTo(10);
    expect(r.rows[1].mean).toBeCloseTo(21);
    expect(r.rows[0].up).toBe(1);
    expect(r.paths[1][0]).toBe(0);
    expect(r.rows[0].base).toBeCloseTo(mean([10, 10, (100 / 121 - 1) * 100, -10, 10, 10]));
  });
  it('first bar of a run, spacing, end of data and direction', () => {
    const c = [1, 1, 1, 0, 1, 0, 1, 1];
    expect(eventStudy(close, c, 2, { edge: true }).at).toEqual([0, 4]);
    expect(eventStudy(close, c, 2, { apart: true }).at).toEqual([0, 2, 4]);
    expect(eventStudy(close, c, 2).skipped).toBe(2);
    expect(eventStudy(close, [1, 0, 0, 0, 0, 0, 0, 0], 1, { dir: -1 }).rows[0].mean).toBeCloseTo(-10);
    expect(eventStudy(close, [NaN, 0, 0, 0, 0, 0, 0, 0], 1).at).toEqual([]);
  });
});

describe('example conditions', () => {
  it('all compile and run', async () => {
    const { EVENT_EXAMPLES } = await import('../src/ui/panels/LabPanels');
    const { compile, validate } = await import('../src/engines/formula');
    const c = normals(300, 8).map(((s) => (z: number) => (s += z))(1000));
    const d = { o: c, h: c.map((x) => x + 1), l: c.map((x) => x - 1), c, v: c.map((_, i) => 1 + (i % 7)), vb: c.map(() => 0.5), t: c.map((_, i) => i * 60_000) };
    for (const [, f] of EVENT_EXAMPLES) {
      expect(validate(f)).toBeNull();
      expect(compile(f)(d)).toHaveLength(300);
    }
  });
});
