import { describe, it, expect } from 'vitest';
import { portfolioBacktest } from '../src/quant/portfolio';
import { runBacktest, type Strategy } from '../src/quant/backtest';
import type { Candle } from '../src/core/types';

const DAY = 86_400_000;
/** geometric path with a constant per-bar return */
function path(n: number, r: number, t0 = 0, p0 = 100): Candle[] {
  const out: Candle[] = [];
  let p = p0;
  for (let i = 0; i < n; i++) {
    const q = p * (1 + r);
    out.push({ t: t0 + i * DAY, o: p, h: Math.max(p, q), l: Math.min(p, q), c: q, v: 1 });
    p = q;
  }
  return out;
}
const flat: () => Strategy = () => ({ name: 'cash', params: {}, onBar: () => null });
const long: () => Strategy = () => ({ name: 'long', params: {}, onBar: (c) => (c.position === 0 ? { kind: 'target', fraction: 1 } : null) });
const cfg = { initialCapital: 100_000, feeTakerBps: 0, feeMakerBps: 0, slippageBps: 0 };

describe('portfolio backtest', () => {
  it('a cash strategy keeps the portfolio flat and splits capital by weight', () => {
    const r = portfolioBacktest(
      [
        { id: 'A', candles: path(30, 0.01), weight: 3 },
        { id: 'B', candles: path(30, -0.01), weight: 1 },
      ],
      flat,
      cfg,
    );
    expect(r.legs.map((l) => l.weight)).toEqual([0.75, 0.25]);
    expect(r.equity.every((e) => Math.abs(e - 100_000) < 1e-6)).toBe(true);
    // benchmark = 75% of A buy-and-hold + 25% of B buy-and-hold
    expect(r.benchmark.equity[r.benchmark.equity.length - 1]).toBeGreaterThan(100_000);
  });

  it('combined equity equals the sum of the sleeves run on their own', () => {
    const A = path(40, 0.004),
      B = path(40, -0.002);
    const r = portfolioBacktest([{ id: 'A', candles: A }, { id: 'B', candles: B }], long, cfg);
    const a = runBacktest(A, long(), { ...cfg, initialCapital: 50_000 });
    const b = runBacktest(B, long(), { ...cfg, initialCapital: 50_000 });
    expect(r.equity[r.equity.length - 1]).toBeCloseTo(a.equity[a.equity.length - 1] + b.equity[b.equity.length - 1], 6);
    expect(r.legs[0].contribution + r.legs[1].contribution).toBeCloseTo(1, 9);
    expect(r.legs[0].pnl).toBeGreaterThan(0);
    expect(r.legs[1].pnl).toBeLessThan(0);
  });

  it('aligns sleeves with different histories by carrying values forward', () => {
    const r = portfolioBacktest(
      [
        { id: 'old', candles: path(20, 0.01, 0) },
        { id: 'new', candles: path(10, 0.01, 10 * DAY) },
      ],
      flat,
      cfg,
    );
    expect(r.t).toHaveLength(20);
    expect(r.equity[0]).toBeCloseTo(100_000, 6); // the new sleeve holds cash before its first bar
  });

  it('rebalancing restores target weights', () => {
    const r = portfolioBacktest([{ id: 'up', candles: path(60, 0.01) }, { id: 'down', candles: path(60, -0.01) }], long, cfg, undefined, 10 * DAY);
    expect(r.rebalances).toBeGreaterThanOrEqual(5);
    const nr = portfolioBacktest([{ id: 'up', candles: path(60, 0.01) }, { id: 'down', candles: path(60, -0.01) }], long, cfg);
    expect(r.equity[r.equity.length - 1]).not.toBeCloseTo(nr.equity[nr.equity.length - 1], 0);
    expect(r.correlation.matrix[0][0]).toBeCloseTo(1, 9);
    // attribution: sleeve P&Ls (transfers excluded) add up to the portfolio P&L
    const total = r.equity[r.equity.length - 1] - 100_000;
    expect(r.legs[0].pnl + r.legs[1].pnl).toBeCloseTo(total, 6);
    expect(r.legs[1].pnl).toBeLessThan(0); // the falling asset never shows a profit from receiving rebalancing capital
  });
});

describe('portfolio optimisation', () => {
  it('runs every combination on all sleeves and ranks by portfolio Sharpe', async () => {
    const { optimisePortfolio } = await import('../src/quant/portfolio');
    const { STRATEGIES } = await import('../src/quant/strategies');
    const { rng } = await import('../src/quant/stats');
    const mk = (seed: number) => {
      const r = rng(seed);
      let p = 100;
      return Array.from({ length: 400 }, (_, i) => {
        const q = p * (1 + (r() - 0.48) * 0.03);
        const c = { t: i * DAY, o: p, h: Math.max(p, q), l: Math.min(p, q), c: q, v: 1 };
        p = q;
        return c;
      });
    };
    const rows = optimisePortfolio([{ id: 'A', candles: mk(1) }, { id: 'B', candles: mk(2) }], STRATEGIES['ma-cross'], cfg, { fast: 20, slow: 50, short: 1 }, [
      { key: 'fast', values: [5, 10, 20] },
      { key: 'slow', values: [30, 60] },
    ]);
    expect(rows).toHaveLength(6);
    for (let k = 1; k < rows.length; k++) expect(rows[k - 1].sharpe).toBeGreaterThanOrEqual(rows[k].sharpe);
    expect(new Set(rows.map((r) => `${r.params.fast}/${r.params.slow}`)).size).toBe(6);
    expect(rows.every((r) => r.params.short === 1)).toBe(true);
  });
});
