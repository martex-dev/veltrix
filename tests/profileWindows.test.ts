import { describe, it, expect } from 'vitest';
import { profileFromTrades } from '../src/engines/profile';
import { TradeStore } from '../src/engines/tradeStore';

describe('anchored and delta profiles', () => {
  const st = new TradeStore(100);
  [
    [1000, 100, 5, 'buy'],
    [2000, 101, 1, 'sell'],
    [3000, 101, 2, 'buy'],
    [4000, 102, 3, 'sell'],
    [5000, 101, 1, 'sell'],
  ].forEach(([ts, price, size, side]) => st.push({ ts: ts as number, price: price as number, size: size as number, side: side as 'buy' | 'sell' }));

  it('an anchored profile counts only trades from the anchor to the end (inclusive)', () => {
    const vp = profileFromTrades(st, 2000, 4000, 1, 1);
    expect([...vp.rows.keys()].sort()).toEqual([101, 102]);
    expect(vp.rows.get(101)).toEqual({ row: 101, vol: 3, buy: 2, sell: 1 });
    expect(vp.poc).toBe(101);
    expect(vp.total).toBe(6);
  });

  it('delta per row is buy minus sell volume, summing to the window delta', () => {
    const vp = profileFromTrades(st, 0, 1e9, 1, 1);
    const delta = [...vp.rows.values()].map((r) => [r.row, r.buy - r.sell]);
    expect(delta.sort((a, b) => a[0] - b[0])).toEqual([
      [100, 5],
      [101, 0],
      [102, -3],
    ]);
  });
});
