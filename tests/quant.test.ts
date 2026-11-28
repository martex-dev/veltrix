import { describe, it, expect } from 'vitest';
import * as St from '../src/quant/stats';
import { runBacktest, type Strategy } from '../src/quant/backtest';
import { STRATEGIES } from '../src/quant/strategies';
import { optimize, walkForward, monteCarlo, gridValues, geneticOptimize } from '../src/quant/optimize';
import type { Candle } from '../src/core/types';

describe('stats', () => {
  it('mean/std/skew/kurtosis against hand values', () => {
    const x = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(St.mean(x)).toBe(5);
    expect(St.std(x)).toBeCloseTo(Math.sqrt(32 / 7), 12);
    expect(St.skew([1, 2, 3])).toBeCloseTo(0, 12);
    // excel KURT of [1,2,3,4,5,6,7,8,9,10] = -1.2
    expect(St.kurtosis([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toBeCloseTo(-1.2, 10);
  });
  it('quantile (linear interpolation, Excel PERCENTILE.INC)', () => {
    expect(St.quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(St.quantile([1, 2, 3, 4, 5], 0.9)).toBeCloseTo(4.6, 12);
  });
  it('correlation & beta', () => {
    const a = [1, 2, 3, 4, 5],
      b = [2, 4, 6, 8, 10];
    expect(St.correlation(a, b)).toBeCloseTo(1, 12);
    expect(St.correlation(a, b.map((x) => -x))).toBeCloseTo(-1, 12);
    expect(St.beta(b, a)).toBeCloseTo(2, 12);
  });
  it('drawdown', () => {
    const d = St.drawdowns([100, 120, 90, 130, 65]);
    expect(d.maxDD).toBeCloseTo(0.5, 12);
  });
  it('historical VaR/CVaR', () => {
    const r = Array.from({ length: 100 }, (_, i) => (i - 50) / 1000); // -0.05..0.049
    const v = St.historicalVaR(r, 0.95);
    expect(v.var).toBeCloseTo(0.04505, 4);
    expect(v.cvar).toBeGreaterThan(v.var);
  });
  it('invNorm', () => {
    expect(St.invNorm(0.975)).toBeCloseTo(1.959964, 5);
    expect(St.invNorm(0.5)).toBeCloseTo(0, 9);
  });
  it('sharpe of a constant-return series is infinite-ish / sortino NaN-free when there are losses', () => {
    const eq = [100];
    for (let i = 0; i < 100; i++) eq.push(eq[i] * (i % 2 ? 1.02 : 0.99));
    const m = St.perfMetrics(eq, 365);
    expect(m.sharpe).toBeGreaterThan(0);
    expect(isFinite(m.sortino)).toBe(true);
    expect(m.totalReturn).toBeCloseTo(Math.pow(1.02 * 0.99, 50) - 1, 10);
  });
  it('hurst ≈ 0.5 for random walk increments', () => {
    const r = St.rng(1);
    const x = Array.from({ length: 4096 }, () => r() - 0.5);
    const h = St.hurst(x);
    expect(h).toBeGreaterThan(0.4);
    expect(h).toBeLessThan(0.65);
  });
});

function synth(n = 400, seed = 3): Candle[] {
  const r = St.rng(seed);
  const out: Candle[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    const ret = (r() - 0.48) * 0.04 + 0.01 * Math.sin(i / 25);
    const c = o * (1 + ret);
    const h = Math.max(o, c) * (1 + r() * 0.01),
      l = Math.min(o, c) * (1 - r() * 0.01);
    const v = 1000 + r() * 500;
    out.push({ t: i * 86400_000, o, h, l, c, v, vb: v * (0.5 + ret * 5) });
    p = c;
  }
  return out;
}

describe('backtester', () => {
  it('fills at NEXT bar open (no look-ahead) and charges fees + slippage', () => {
    const candles: Candle[] = [
      { t: 0, o: 100, h: 100, l: 100, c: 100, v: 1 },
      { t: 86400_000, o: 110, h: 110, l: 110, c: 110, v: 1 },
      { t: 2 * 86400_000, o: 120, h: 120, l: 120, c: 120, v: 1 },
    ];
    const s: Strategy = { name: 't', params: {}, onBar: (x) => (x.i === 0 ? { kind: 'target', fraction: 1 } : null) };
    const r = runBacktest(candles, s, { feeTakerBps: 10, slippageBps: 0, constantFundingRate: 0, initialCapital: 1000 });
    expect(r.trades.length).toBe(1);
    expect(r.trades[0].entry).toBe(110); // bar 1 open, not bar 0 close
    // qty = 1000/110; entry fee 0.1% of 1000; exit at 120 end-of-data fee 0.1% of qty*120
    const qty = 1000 / 110;
    const expected = 1000 + qty * (120 - 110) - 1000 * 0.001 - qty * 120 * 0.001;
    expect(r.equity[r.equity.length - 1]).toBeCloseTo(expected, 8);
  });

  it('strategy cannot observe future bars', () => {
    const candles = synth(50);
    let maxSeen = 0;
    const s: Strategy = {
      name: 'peek',
      params: {},
      onBar: (x) => {
        expect(x.c.length).toBe(x.i + 1);
        for (const k in x.ind) expect(x.ind[k].length).toBe(x.i + 1);
        maxSeen = Math.max(maxSeen, x.c.length);
        return null;
      },
      prepare: (d) => ({ c: d.c }),
    };
    runBacktest(candles, s);
    expect(maxSeen).toBe(49); // last bar is never decided upon (no next bar to fill)
  });

  it('stop assumed before take-profit when both touched', () => {
    const c: Candle[] = [
      { t: 0, o: 100, h: 100, l: 100, c: 100, v: 1 },
      { t: 1, o: 100, h: 100, l: 100, c: 100, v: 1 },
      { t: 2, o: 100, h: 120, l: 80, c: 100, v: 1 },
      { t: 3, o: 100, h: 100, l: 100, c: 100, v: 1 },
    ];
    const s: Strategy = { name: 't', params: {}, onBar: (x) => (x.i === 0 ? { kind: 'target', fraction: 1, stop: 90, take: 110 } : null) };
    const r = runBacktest(c, s, { feeTakerBps: 0, slippageBps: 0, constantFundingRate: 0 });
    expect(r.trades[0].reason).toBe('stop');
    expect(r.trades[0].exit).toBe(90);
  });

  it('charges funding on held perp positions', () => {
    const c: Candle[] = Array.from({ length: 4 }, (_, i) => ({ t: i * 8 * 3600_000, o: 100, h: 100, l: 100, c: 100, v: 1 }));
    const s: Strategy = { name: 't', params: {}, onBar: (x) => (x.i === 0 ? { kind: 'target', fraction: 1 } : null) };
    const r = runBacktest(c, s, { feeTakerBps: 0, slippageBps: 0, constantFundingRate: 0.001, initialCapital: 1000, fundingIntervalMs: 8 * 3600_000 });
    // in position from bar1 open; funding at t=8h? fundings at bar1 (8h), bar2 (16h), bar3 (24h) → 3 × 0.1% × 1000
    expect(r.totalFunding).toBeCloseTo(3, 6);
  });

  it('daily loss limit halts trading', () => {
    const c: Candle[] = [100, 100, 50, 50, 50].map((p, i) => ({ t: i * 3600_000, o: p, h: p, l: p, c: p, v: 1 }));
    const s: Strategy = { name: 't', params: {}, onBar: (x) => (x.position === 0 ? { kind: 'target', fraction: 1 } : null) };
    const r = runBacktest(c, s, { feeTakerBps: 0, slippageBps: 0, constantFundingRate: 0, maxDailyLoss: 0.2 });
    expect(r.trades.length).toBe(1);
    expect(r.assumptions.join(' ')).toMatch(/halted/);
  });

  it('built-in strategies run and disclose assumptions', () => {
    const candles = synth(500);
    for (const k of Object.keys(STRATEGIES)) {
      const r = runBacktest(candles, STRATEGIES[k]());
      expect(r.equity.length).toBe(500);
      expect(r.assumptions.length).toBeGreaterThan(5);
      expect(isFinite(r.metrics.maxDD)).toBe(true);
    }
  });

  it('is deterministic', () => {
    const candles = synth(300);
    const a = runBacktest(candles, STRATEGIES['ma-cross']());
    const b = runBacktest(candles, STRATEGIES['ma-cross']());
    expect(a.equity).toEqual(b.equity);
  });
});

describe('optimisation', () => {
  const candles = synth(600);
  it('grid enumerates combinations', () => {
    expect(gridValues([{ key: 'a', from: 1, to: 3, step: 1 }, { key: 'b', from: 0.5, to: 1, step: 0.5 }]).length).toBe(6);
  });
  it('optimize returns sorted rows', () => {
    const rows = optimize(candles, STRATEGIES['ma-cross'], [{ key: 'fast', from: 5, to: 15, step: 5 }, { key: 'slow', from: 30, to: 60, step: 15 }], {}, 'sharpe');
    expect(rows.length).toBe(9);
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].score).toBeGreaterThanOrEqual(rows[i].score);
  });
  it('genetic optimizer is deterministic for a seed', () => {
    const rg = [{ key: 'fast', from: 5, to: 30, step: 1 }, { key: 'slow', from: 31, to: 90, step: 1 }];
    const a = geneticOptimize(candles, STRATEGIES['ma-cross'], rg, {}, 'sharpe', { pop: 8, gens: 3, seed: 5, mutation: 0.2 });
    const b = geneticOptimize(candles, STRATEGIES['ma-cross'], rg, {}, 'sharpe', { pop: 8, gens: 3, seed: 5, mutation: 0.2 });
    expect(a[0].params).toEqual(b[0].params);
  });
  it('walk-forward stitches only out-of-sample equity', () => {
    const wf = walkForward(candles, STRATEGIES['ma-cross'], [{ key: 'fast', from: 5, to: 15, step: 5 }], {}, 'sharpe', 200, 100);
    expect(wf.windows.length).toBe(4);
    expect(wf.stitched.length).toBe(400);
    for (const w of wf.windows) expect(w.oosFrom).toBeGreaterThan(w.isTo);
  });
  it('monte carlo is seeded and produces percentiles', () => {
    const r = runBacktest(candles, STRATEGIES['rsi-revert']());
    const a = monteCarlo(r, 200, 1),
      b = monteCarlo(r, 200, 1);
    expect(a.p50).toBe(b.p50);
    if (r.trades.length) expect(a.p5).toBeLessThanOrEqual(a.p95);
  });
});
