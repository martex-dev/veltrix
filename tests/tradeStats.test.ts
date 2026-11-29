import { describe, it, expect } from 'vitest';
import { positionStats, globalStats } from '../src/paper/tradeStats';
import type { Fill } from '../src/paper/engine';

let id = 0;
const F = (ts: number, side: 'buy' | 'sell', qty: number, price: number, fee = 0): Fill => ({ id: ++id, orderId: id, ts, symbol: 'X', side, qty, price, fee, liquidity: 'taker', realized: 0 });
// synthetic price path: rises to 110 by t=20, dips to 95 at t=40, 120 at t=100
const path = [
  [0, 100],
  [10, 105],
  [20, 110],
  [30, 102],
  [40, 95],
  [50, 101],
  [100, 120],
] as const;
const range = (_s: string, t0: number, t1: number) => {
  const xs = path.filter(([t]) => t >= t0 && t <= t1).map(([, p]) => p);
  return xs.length ? { hi: Math.max(...xs), lo: Math.min(...xs), last: xs[xs.length - 1] } : null;
};

describe('trading statistics (flat-to-flat positions)', () => {
  it('splits positions at flat, scales in/out, and handles a flip', () => {
    const fills = [
      F(0, 'buy', 1, 100, 0.1),
      F(10, 'buy', 1, 104, 0.1), // scale in → avg 102
      F(20, 'sell', 2, 110, 0.2), // flat → PID 1 closed: +16 − 0.4
      F(30, 'sell', 1, 102, 0.1), // PID 2 short
      F(50, 'buy', 3, 101, 0.3), // covers 1 (+1 − 0.1) and flips long 2 (PID 3, open)
    ];
    const pos = positionStats(fills, range, 20, 1000);
    expect(pos.map((p) => [p.pid, p.side, p.open, p.maxSize, p.fills])).toEqual([
      [1, 1, false, 2, 3],
      [2, -1, false, 1, 2],
      [3, 1, true, 2, 1],
    ]);
    expect(pos[0].avgEntry).toBeCloseTo(102, 10);
    expect(pos[0].pnl).toBeCloseTo(16 - 0.4, 10);
    expect(pos[1].pnl).toBeCloseTo(1 - 0.1 - 0.1, 10);
    expect(pos[2].fees).toBeCloseTo(0.2, 10); // the flipping fill's fee is split 1/3 : 2/3
    // PID 1 (long, avg 102, t 0..20): hi 110, lo 100 → MFE 8, MAE 2; post (20..40): hi 110 lo 95 → MAE post 7
    expect([pos[0].mfe, pos[0].mae]).toEqual([8, 2]);
    expect([pos[0].mfePost, pos[0].maePost, pos[0].ltpPost]).toEqual([8, 7, 95]);
    const g = globalStats(pos, fills, 4);
    expect(g).toMatchObject({ trades: 2, wins: 2, losses: 0, scratches: 0, buys: 1, sells: 1, ordersCancelled: 4, volume: 8 });
    expect(g.pnl).toBeCloseTo(15.6 + 0.8, 10);
  });
  it('counts a zero-P&L round trip as a scratch and leaves post stats empty until the interval passes', () => {
    const pos = positionStats([F(0, 'buy', 1, 100), F(10, 'sell', 1, 100)], range, 1000, 50);
    expect(globalStats(pos, [], 0).scratches).toBe(1);
    expect(Number.isNaN(pos[0].maePost)).toBe(true);
    // no price data for the interval → unknown, not zero
    const none = positionStats([F(0, 'buy', 1, 100)], () => null, 0, 50);
    expect(Number.isNaN(none[0].mae) && Number.isNaN(none[0].mfe)).toBe(true);
  });
});
