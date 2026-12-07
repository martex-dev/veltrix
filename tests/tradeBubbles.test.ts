/** Incremental heatmap bubbles must equal grouping every visible trade from scratch. */
import { describe, it, expect } from 'vitest';
import { TradeBubbles, type BubbleView } from '../src/engines/tradeBubbles';
import { TradeStore } from '../src/engines/tradeStore';
import { TapeEngine } from '../src/engines/tape';
import { drawGap } from '../src/ui/renderStats';

const rng = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const visible = (b: TradeBubbles, v: BubbleView) => {
  const out: any[] = [];
  for (let s = Math.floor(v.t0 / v.sliceMs); s <= Math.floor(v.t1 / v.sliceMs); s++) {
    const x = b.slices.get(s);
    if (x) out.push([s, x.buy.toFixed(6), x.sell.toFixed(6), [...x.bubbles].sort((p, q) => p[0] - q[0]).map(([r, q]) => [r, q.buy.toFixed(6), q.sell.toFixed(6), (q.pv / q.v).toFixed(6)])]);
  }
  return out;
};

describe('trade bubbles', () => {
  for (const rowPi of [0, 4, null])
    it(`equals grouping from scratch while scrolling, panning and rolling over (rowPi ${rowPi})`, () => {
      const rnd = rng(23);
      const st = new TradeStore(900); // rolls over
      const inc = new TradeBubbles();
      let ts = 1_700_000_000_000;
      let pan = 0;
      for (let n = 0; n < 300; n++) {
        for (let k = Math.floor(rnd() * 12); k > 0; k--) st.push({ ts: (ts += Math.floor(rnd() * 60)), price: 100 + Math.floor(rnd() * 200) / 10, size: +(0.01 + rnd()).toFixed(3), side: rnd() < 0.5 ? 'buy' : 'sell' });
        if (rnd() < 0.1) pan = rnd() < 0.5 ? 0 : Math.floor(rnd() * 30_000);
        // the view stays inside what the store still holds
        const t1 = Math.max(ts + 500 - pan, st.firstTs() + 7_000);
        const v: BubbleView = { store: st, t0: t1 - 6_000, t1, sliceMs: 137.31, tick: 0.1, rowPi, minSize: 0.2 };
        inc.update(v);
        const fresh = new TradeBubbles();
        fresh.update(v);
        expect(visible(inc, v)).toEqual(visible(fresh, v));
        // against a direct sum of the trades in the whole slices of the view
        let want = 0;
        st.forEach((t, _p, q) => (Math.floor(t / v.sliceMs) >= Math.floor(v.t0 / v.sliceMs) && Math.floor(t / v.sliceMs) <= Math.floor(v.t1 / v.sliceMs) ? (want += q) : 0));
        const got = visible(inc, v).reduce((a, x) => a + +x[1] + +x[2], 0);
        expect(got).toBeCloseTo(want, 3);
      }
    });

  it('reads each trade once while following, and forgets slices that scrolled away', () => {
    const st = new TradeStore(100_000);
    const b = new TradeBubbles();
    for (let n = 0; n < 5000; n++) {
      st.push({ ts: n * 100, price: 100, size: 1, side: 'buy' });
      b.update({ store: st, t0: n * 100 - 10_000, t1: n * 100, sliceMs: 500, tick: 1, rowPi: 1, minSize: 0 });
    }
    expect(b.read).toBe(5000);
    expect(b.slices.size).toBeLessThan(45); // 20 visible + at most one more view
  });
});

describe('draw budget', () => {
  it('slows an expensive panel down, leaves a cheap one alone', () => {
    expect(drawGap(30, 2)).toBeCloseTo(1000 / 30, 6);
    expect(drawGap(30, 15)).toBeCloseTo(100, 6); // 15 ms at 15 % of the thread → 10 per second
  });
});

describe('tape statistics', () => {
  it('pace and size percentile match a direct count', () => {
    const rnd = rng(9);
    const t = new TapeEngine({ reconstruct: false });
    const ev: { ts: number; size: number; side: number }[] = [];
    let ts = 1_000_000;
    for (let n = 0; n < 3000; n++) {
      ts += Math.floor(rnd() * 300);
      const size = +(rnd() * 5).toFixed(3),
        side = rnd() < 0.5 ? 'buy' : 'sell';
      t.onTrade(ts, 100, size, side as 'buy' | 'sell');
      ev.push({ ts, size, side: side === 'buy' ? 1 : -1 });
    }
    const now = ts + 1234,
      look = 10_000,
      avg = 120_000;
    const p = t.pace(now, look, avg);
    const cnt = ev.filter((e) => e.ts >= now - look).length;
    expect(p.rate).toBeCloseTo(cnt / 10, 9);
    const buckets = Array.from({ length: 12 }, (_, b) => ev.filter((e) => Math.floor((e.ts - (now - avg)) / look) === b).length / 10).filter((x) => x > 0);
    expect(p.avg).toBeCloseTo(buckets.reduce((a, b) => a + b, 0) / buckets.length, 9);
    expect(p.pct).toBeCloseTo(buckets.filter((r) => r <= p.rate).length / buckets.length, 9);
    expect(p.peak).toBeCloseTo(Math.max(p.rate, ...buckets), 9);
    const sorted = ev.map((e) => e.size).sort((a, b) => a - b);
    for (const q of [0, 0.5, 0.99]) expect(t.sizePercentile(q)).toBe(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]);
  });

  it('pace stays right after the event buffer has grown and dropped its older half', () => {
    const t = new TapeEngine({ reconstruct: false, capacity: 10 });
    for (let n = 0; n < 250_000; n++) t.onTrade(n, 100, 1, n % 4 ? 'buy' : 'sell');
    const p = t.pace(249_999, 10_000, 100_000);
    expect([p.buy + p.sell, p.buy, p.balance]).toEqual([10_001, 7501, (7501 - 2500) / 10_001]); // both ends inclusive
    expect(p.avg).toBeCloseTo(1000, 6);
  });
});
