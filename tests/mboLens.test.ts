import { describe, it, expect } from 'vitest';
import { mboLens, sizeDistribution, type MboOrder } from '../src/engines/mboLens';

const O = (side: 1 | -1, price: number, size: number, seen = 0, exec = 0): MboOrder => ({ side, price, size, exec, seen });

describe('MBO lens (Tradermap-style filters and transforms)', () => {
  const orders = [O(1, 100, 1), O(1, 100, 3), O(1, 99.5, 10, 9000), O(-1, 101, 2), O(-1, 101, 2, 0, 2) /* fully executed */, O(-1, 102, 0.5)];
  it('counts orders, total and average size per row, skipping executed orders', () => {
    const r = mboLens(orders, { tick: 0.5, group: 1, lo: 90, hi: 110, now: 10_000 });
    const at = (side: number, p: number) => r.find((x) => x.side === side && x.price === p)!;
    expect([at(1, 100).orders, at(1, 100).size, at(1, 100).avg]).toEqual([2, 4, 2]);
    expect(at(-1, 101).orders).toBe(1);
  });
  it('size-range and order-duration filters run before the transforms', () => {
    const r = mboLens(orders, { tick: 0.5, group: 1, lo: 90, hi: 110, now: 10_000, minSize: 2, maxSize: 5 });
    expect(r.map((x) => [x.side, x.price, x.size])).toEqual([
      [-1, 101, 2],
      [1, 100, 3],
    ]);
    const aged = mboLens(orders, { tick: 0.5, group: 1, lo: 90, hi: 110, now: 10_000, minAgeMs: 5_000 });
    expect(aged.find((x) => x.price === 99.5)).toBeUndefined(); // seen 1 s ago
    expect(aged.find((x) => x.price === 100)!.orders).toBe(2);
  });
  it('groups rows and keeps cancelled size for the window', () => {
    const r = mboLens(orders, { tick: 0.5, group: 2, lo: 90, hi: 110, now: 10_000, cancels: [{ ts: 9_000, side: 1, price: 100.5, size: 7 }, { ts: 1_000, side: 1, price: 100, size: 9 }], cancelWindowMs: 5_000 });
    const b = r.find((x) => x.side === 1 && x.price === 100)!; // rows of 2 ticks: 100 and 100.5 together
    expect([b.size, b.cancelled]).toEqual([4, 7]); // the old cancellation expired
  });
  it('distribution of orders by size in log bins', () => {
    const d = sizeDistribution(orders, 1); // decades
    expect(d.map((x) => [x.lo, x.bids, x.asks])).toEqual([
      [0.1, 0, 1], // 0.5
      [1, 2, 1], // 1, 3 | 2
      [10, 1, 0], // 10
    ]);
  });
});
