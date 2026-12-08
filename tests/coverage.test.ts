/**
 * Coverage pass (session 12): unit tests for features that were registered as "Implemented"
 * without their own tests.
 */
import { describe, it, expect } from 'vitest';
import { buildPalette, type PaletteName } from '../src/engines/heatmap';
import { liquiditySentiment, FlowDetector } from '../src/engines/orderflow';
import { OrderBook } from '../src/engines/orderbook';
import { RateLimiter } from '../src/data/ws';
import { PaperEngine } from '../src/paper/engine';
import { profileFromTrades } from '../src/engines/profile';
import { TradeStore } from '../src/engines/tradeStore';

const book = (bids: [number, number][], asks: [number, number][]) => {
  const b = new OrderBook(1);
  b.loadSnapshot({ ts: 0, bids, asks });
  return b;
};

describe('heatmap colour maps', () => {
  it('every palette is a 256-entry LUT that starts dark and ends bright', () => {
    for (const name of ['veltrix', 'thermal', 'greyscale', 'ocean', 'ember'] as PaletteName[]) {
      const lut = buildPalette(name);
      expect(lut.length).toBe(256);
      const lum = (c: number) => (c & 0xff) + ((c >>> 8) & 0xff) + ((c >>> 16) & 0xff); // ABGR little-endian
      expect(lum(lut[255])).toBeGreaterThan(lum(lut[0]));
      expect(lut[0] >>> 24).toBe(0xff); // opaque
    }
  });
});

describe('near / far liquidity sentiment', () => {
  it('compares resting size near the touch with size further away, per side', () => {
    const b = book(
      [
        [99, 4],
        [95, 1],
        [80, 10],
      ],
      [
        [101, 1],
        [104, 3],
      ],
    );
    const s = liquiditySentiment(b, 2, 10);
    expect([s.nearBid, s.nearAsk, s.farBid, s.farAsk]).toEqual([4, 1, 1, 3]); // 80 is beyond 10 ticks
    expect(s.near).toBeCloseTo((4 - 1) / 5, 10);
    expect(s.far).toBeCloseTo((1 - 3) / 4, 10);
  });
});

describe('liquidity pulled / added events', () => {
  it('reports a large level that shrinks without executions, and a large addition', () => {
    const b = book(
      Array.from({ length: 20 }, (_, i) => [99 - i, 1] as [number, number]),
      Array.from({ length: 20 }, (_, i) => [101 + i, 1] as [number, number]),
    );
    const f = new FlowDetector({ wallMult: 5, wallNearTicks: 10 } as any);
    const ev: any[] = [];
    f.onEvent((e) => ev.push(e));
    f.onLevel({ side: 1, pi: 97, prev: 1, next: 8 } as any, 1, b, 0); // +7 ≥ 5× median 1
    f.onLevel({ side: -1, pi: 103, prev: 9, next: 1 } as any, 2, b, 0); // −8, nothing executed
    f.onLevel({ side: -1, pi: 104, prev: 9, next: 1 } as any, 3, b, 8); // shrank by executions → not "pulled"
    expect(ev.map((e) => [e.kind, e.side, e.price, e.size])).toEqual([
      ['liquidity-added', 'bid', 97, 7],
      ['liquidity-pulled', 'ask', 103, 8],
    ]);
  });
});

describe('REST rate limiter', () => {
  it('lets a burst through up to the budget, then waits for refill', async () => {
    const r = new RateLimiter(600); // 10 per second
    const t0 = Date.now();
    for (let i = 0; i < 600; i++) await r.take(); // full bucket: no wait
    expect(Date.now() - t0).toBeLessThan(200);
    const t1 = Date.now();
    await r.take(2); // needs ≈ 200 ms of refill
    expect(Date.now() - t1).toBeGreaterThanOrEqual(150);
  });
  it('a heavy request is not overtaken by light ones, and background work goes last', async () => {
    const r = new RateLimiter(6000); // 100 per second
    await r.take(6000);
    const order: string[] = [];
    const ask = (n: string, w: number, bg = false) => r.take(w, bg).then(() => void order.push(n));
    await Promise.all([ask('history 1', 5, true), ask('history 2', 5, true), ask('heavy', 20), ask('light', 1)]);
    expect(order).toEqual(['heavy', 'light', 'history 1', 'history 2']);
  });
});

describe('perpetual funding on the paper account', () => {
  it('longs pay positive funding, shorts receive it, flat pays nothing', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0, startBalance: 10_000 });
    const b = book([[99, 100]], [[100, 100]]);
    pe.place({ symbol: 'L', side: 'buy', type: 'market', qty: 2, reduceOnly: false, postOnly: false, tif: 'IOC' }, b, 0);
    pe.place({ symbol: 'S', side: 'sell', type: 'market', qty: 1, reduceOnly: false, postOnly: false, tif: 'IOC' }, b, 0);
    const bal = pe.balance;
    pe.applyFunding('L', 0.0001, 100, 1); // pays 2 × 100 × 0.0001 = 0.02
    pe.applyFunding('S', 0.0001, 100, 1); // receives 0.01
    pe.applyFunding('FLAT', 0.01, 100, 1);
    expect(pe.balance).toBeCloseTo(bal - 0.02 + 0.01, 10);
    expect(pe.positions.get('L')!.funding).toBeCloseTo(0.02, 10);
    expect(pe.positions.get('S')!.funding).toBeCloseTo(-0.01, 10);
  });
});

describe('HVN / LVN detection', () => {
  it('finds a high-volume node and the low-volume node between two clusters', () => {
    const st = new TradeStore(10_000);
    let t = 0;
    const add = (price: number, n: number) => {
      for (let i = 0; i < n; i++) st.push({ ts: t++, price, size: 1, side: 'buy' });
    };
    // thin tails, two humps (peaks at 102 and 112) and a valley around 107. (Smoothing uses partial
    // windows at the extremes, so a hump that touches the profile edge would read highest at the edge.)
    [1, 1, 1, 5, 20, 40, 20, 5, 2, 1, 1, 1, 2, 5, 20, 40, 20, 5, 1, 1, 1].forEach((n, k) => add(97 + k, n));
    const vp = profileFromTrades(st, 0, t, 1, 1, 0.7);
    expect(vp.hvn).toContain(102);
    expect(vp.hvn).toContain(112);
    expect(vp.lvn.some((r) => r >= 106 && r <= 108)).toBe(true);
  });
});
