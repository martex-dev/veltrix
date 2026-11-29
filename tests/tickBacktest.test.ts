import { describe, it, expect } from 'vitest';
import { runTickBacktest, tickSweep, sweepAxis, TICK_STRATEGIES, type TickStrategy } from '../src/quant/tickBacktest';
import type { RecEvent } from '../src/data/recorder';
import type { Instrument } from '../src/core/types';
import { rng } from '../src/quant/stats';

const inst: Instrument = { id: 'TEST:XYZ', exchange: 't', symbol: 'XYZ', base: 'X', quote: 'USD', type: 'perp', tickSize: 1, lotSize: 0.001, multiplier: 1 };

function trend(n: number, withBook: boolean, seed = 1): RecEvent[] {
  const r = rng(seed);
  const ev: RecEvent[] = [];
  let px = 1000,
    ts = 0;
  if (withBook) ev.push({ k: 's', d: { ts: 0, bids: Array.from({ length: 30 }, (_, i) => [px - 1 - i, 5] as [number, number]), asks: Array.from({ length: 30 }, (_, i) => [px + 1 + i, 5] as [number, number]) } });
  for (let i = 0; i < n; i++) {
    ts += 100;
    const up = r() < 0.6;
    px += up ? 1 : -1;
    ev.push({ k: 't', d: { ts, price: px, size: 1 + r(), side: up ? 'buy' : 'sell' } });
    if (withBook) ev.push({ k: 'd', d: { ts, bids: [[px - 1, 5]], asks: [[px + 1, 5]] } });
  }
  return ev;
}

const always: TickStrategy = {
  name: 'always long',
  desc: '',
  needsBook: false,
  params: {},
  onBar: (_b, c) => (c.position === 0 ? { action: 'buy', tpTicks: 5, slTicks: 5 } : null),
};

describe('tick-level backtester', () => {
  it('is deterministic for identical event streams', async () => {
    const ev = trend(3000, true);
    const a = await runTickBacktest(inst, ev, always, { spec: { type: 'tick', value: 50 }, qty: 1, group: 1 });
    const b = await runTickBacktest(inst, ev, always, { spec: { type: 'tick', value: 50 }, qty: 1, group: 1 });
    expect(a.equity).toEqual(b.equity);
    expect(a.trades.length).toBeGreaterThan(0);
    expect(a.trades.length).toBe(b.trades.length);
  });

  it('executes only after latency (no fill at the decision event)', async () => {
    const ev = trend(500, false);
    const r = await runTickBacktest(inst, ev, always, { spec: { type: 'tick', value: 20 }, qty: 1, latencyMs: 1000, group: 1 });
    // first bar closes at the 21st trade (ts = 2100) → execution at ts >= 3100
    expect(r.trades[0].entryT).toBeGreaterThanOrEqual(2100 + 1000);
  });

  it('discloses trades-only execution and charges taker fees', async () => {
    const ev = trend(800, false);
    const r = await runTickBacktest(inst, ev, always, { spec: { type: 'tick', value: 25 }, qty: 1, slipTicks: 2, takerBps: 10, group: 1 });
    expect(r.assumptions.join(' ')).toMatch(/Trades only/);
    expect(r.fees).toBeGreaterThan(0);
    // TP/SL brackets close positions: every trade's |exit-entry| is around 5 ticks (+ slippage, gaps)
    for (const t of r.trades) expect(Math.abs(t.exit - t.entry)).toBeLessThanOrEqual(12);
  });

  it('built-in tick strategies run on a book recording', async () => {
    const ev = trend(4000, true, 3);
    for (const k of Object.keys(TICK_STRATEGIES)) {
      const r = await runTickBacktest(inst, ev, TICK_STRATEGIES[k](), { spec: { type: 'tick', value: 100 }, qty: 1 });
      expect(r.events).toBe(ev.length);
      expect(r.bars).toBeGreaterThan(10);
      expect(isFinite(r.metrics.totalReturn)).toBe(true);
    }
  });

  it('sweeps a parameter grid deterministically over the same events', async () => {
    const ev = trend(1500, false, 2);
    const axes = [sweepAxis('tp', 40), sweepAxis('sl', 25)];
    expect(axes[0].values).toEqual([20, 30, 40, 50, 60]);
    const a = await tickSweep(inst, ev, TICK_STRATEGIES['stacked-imbalance'], { spec: { type: 'tick', value: 50 }, qty: 1, group: 1 }, TICK_STRATEGIES['stacked-imbalance']().params, axes);
    const b = await tickSweep(inst, ev, TICK_STRATEGIES['stacked-imbalance'], { spec: { type: 'tick', value: 50 }, qty: 1, group: 1 }, TICK_STRATEGIES['stacked-imbalance']().params, axes);
    expect(a.length).toBe(25);
    expect(a.map((c) => c.ret)).toEqual(b.map((c) => c.ret));
  });

  it('passive limit entries queue, fill as maker, and expire when untouched', async () => {
    const ev = trend(2000, true, 5);
    const r = await runTickBacktest(inst, ev, always, { spec: { type: 'tick', value: 40 }, qty: 1, group: 1, entry: 'limit', limitOffsetTicks: 0, limitTimeoutMs: 2000, makerBps: 0, takerBps: 10 });
    expect(r.assumptions.join(' ')).toMatch(/post-only limits/);
    expect(r.stats.decisions).toBeGreaterThan(0);
    // every decision either filled, or expired, or was still working at the end
    expect(r.trades.length + r.stats.expired).toBeGreaterThan(0);
    const far = await runTickBacktest(inst, ev, always, { spec: { type: 'tick', value: 40 }, qty: 1, group: 1, entry: 'limit', limitOffsetTicks: 500, limitTimeoutMs: 1000 });
    expect(far.trades.length).toBe(0); // 500 ticks away never fills
    expect(far.stats.expired).toBeGreaterThan(0);
  });
});
