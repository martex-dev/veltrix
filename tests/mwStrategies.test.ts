import { describe, it, expect } from 'vitest';
import { vortex, coppock, elderRay, vidya, centerOfGravity, fisherTransform, klinger } from '../src/engines/mwIndicators';
import { STRATEGIES } from '../src/quant/strategies';
import { runBacktest } from '../src/quant/backtest';
import { rng } from '../src/quant/stats';
import type { Candle } from '../src/core/types';

function walk(n: number, seed = 7): Candle[] {
  const r = rng(seed);
  const out: Candle[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const q = p * (1 + (r() - 0.5) * 0.04 + Math.sin(i / 25) * 0.004);
    out.push({ t: i * 3600_000, o: p, h: Math.max(p, q) * (1 + r() * 0.005), l: Math.min(p, q) * (1 - r() * 0.005), c: q, v: 100 + r() * 900 });
    p = q;
  }
  return out;
}

describe('MotiveWave strategy indicators', () => {
  it('Vortex matches a hand calculation', () => {
    const h = [10, 11, 12, 11],
      l = [9, 10, 10, 9],
      c = [9.5, 10.5, 11, 10];
    const v = vortex(h, l, c, 2);
    // bar 2: VM+ = |12−10| + |11−9| = 4; VM− = |10−11| + |10−10| = 1; TR = (11−9.5=1.5 → max(1,1.5,0.5)) + (12−10.5=1.5 → max(2,1.5,0.5)=2) = 3.5
    expect(v.viPlus[2]).toBeCloseTo(4 / 3.5, 10);
    expect(v.viMinus[2]).toBeCloseTo(1 / 3.5, 10);
    expect(Number.isNaN(v.viPlus[1])).toBe(true);
  });
  it('Coppock = WMA of the ROC sum; Elder Ray bull/bear around EMA of the midpoint', () => {
    const c = Array.from({ length: 40 }, (_, i) => 100 + i);
    const k = coppock(c, 14, 11, 10);
    expect(k.slice(0, 23).every((x) => Number.isNaN(x))).toBe(true); // ROC(14) + WMA(10) warm-up
    expect(k[30]).toBeGreaterThan(0);
    const e = elderRay([11, 12, 13], [9, 10, 11], 1); // EMA(·,1) = the midpoint itself
    expect(e.bull).toEqual([1, 1, 1]);
    expect(e.bear).toEqual([-1, -1, -1]);
  });
  it('VIDYA adapts: k = α·σ/MA(σ) clamped to [0, 1]; COG and Fisher rise with price', () => {
    const c = Array.from({ length: 80 }, (_, i) => 100 + (i < 40 ? 0.1 * (i % 2) : (i - 40) * 2));
    const v = vidya(c, 0.2, 10);
    expect(v[79]).toBeGreaterThan(v[50]);
    expect(v[79]).toBeLessThan(c[79]); // lags price
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    expect(centerOfGravity(up, up, 10).cog[29]).toBeGreaterThan(0);
    expect(fisherTransform(up, up, 10).fisher[29]).toBeGreaterThan(1);
  });
  it('Klinger is finite after warm-up and runs in linear time', () => {
    const d = walk(20_000);
    const t0 = performance.now();
    const k = klinger(d.map((x) => x.h), d.map((x) => x.l), d.map((x) => x.c), d.map((x) => x.v));
    expect(performance.now() - t0).toBeLessThan(500);
    expect(k.ko.slice(100).every((x) => isFinite(x))).toBe(true);
  });
});

describe('MotiveWave strategies in the bar backtester', () => {
  const data = walk(1500);
  const ids = Object.keys(STRATEGIES).filter((k) => k.startsWith('mw-'));
  it('ten strategies are registered', () => {
    expect(ids).toHaveLength(10);
  });
  for (const id of ids)
    it(`${id} trades, is deterministic and has no look-ahead`, () => {
      const a = runBacktest(data, STRATEGIES[id](), { feeTakerBps: 5 });
      const b = runBacktest(data, STRATEGIES[id](), { feeTakerBps: 5 });
      expect(a.tradeStats.count).toBeGreaterThan(0);
      expect(a.equity).toEqual(b.equity);
      // no look-ahead: results on the first 1000 bars equal the first 1000 bars of the full run
      const part = runBacktest(data.slice(0, 1000), STRATEGIES[id](), { feeTakerBps: 5 });
      expect(part.equity.slice(0, 990)).toEqual(a.equity.slice(0, 990));
    });
});
