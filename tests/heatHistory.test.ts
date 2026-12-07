/** Delta-stored heatmap history must return exactly what was sampled. */
import { describe, it, expect } from 'vitest';
import { HeatmapHistory } from '../src/engines/heatmap';
import { OrderBook } from '../src/engines/orderbook';

const rng = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** independent reference: the bucketed book, as [row, bid, ask] ascending */
function reference(b: OrderBook, bt: number, range: number) {
  const mid = b.midPi();
  const m = new Map<number, [number, number]>();
  for (const [pi, q] of b.bids) if (pi >= mid * (1 - range)) (m.get(Math.floor(pi / bt)) ?? m.set(Math.floor(pi / bt), [0, 0]).get(Math.floor(pi / bt))!)[0] += q;
  for (const [pi, q] of b.asks) if (pi <= mid * (1 + range)) (m.get(Math.floor(pi / bt)) ?? m.set(Math.floor(pi / bt), [0, 0]).get(Math.floor(pi / bt))!)[1] += q;
  return [...m].map(([r, [x, y]]) => [r, Math.fround(x), Math.fround(y)]).sort((p, q) => p[0] - q[0]);
}
const asRows = (c: ReturnType<HeatmapHistory['col']>) => Array.from(c.rows, (r, k) => [r, c.bid[k], c.ask[k]]);

describe('heatmap history (stored as changes)', () => {
  it('returns every column exactly, in any order, across roll-over, price drift and emptied rows', () => {
    const rnd = rng(17);
    const h = new HeatmapHistory({ bucketTicks: 3, capacity: 150, rangeFrac: 0.03 });
    const kept: { ts: number; rows: number[][]; bb: number }[] = [];
    let mid = 10_000;
    const b = new OrderBook(1);
    for (let n = 0; n < 700; n++) {
      // drift far enough to leave the original range entirely; sometimes jump
      mid += Math.round((rnd() - 0.4) * 8) + (rnd() < 0.01 ? 700 : 0);
      const bids: [number, number][] = [],
        asks: [number, number][] = [];
      for (let k = 1; k < 40; k++) {
        if (rnd() < 0.6) bids.push([mid - k * 4, +(rnd() < 0.7 ? k * 1.1 : rnd() * 9).toFixed(3)]);
        if (rnd() < 0.6) asks.push([mid + k * 4 - 3, +(rnd() < 0.7 ? k * 0.9 : rnd() * 9).toFixed(3)]);
      }
      bids.push([mid - 1, 1.5]); // may share a bucket with the best ask: both sides in one row
      asks.push([mid, 2.5]);
      b.loadSnapshot({ ts: n, bids, asks });
      h.sample(b, n * 250);
      kept.push({ ts: n * 250, rows: reference(b, 3, 0.03), bb: b.bestBid });
      if (kept.length > 150) kept.shift();
      expect(h.length).toBe(kept.length);
      for (let t = 0; t < 4; t++) {
        const i = t === 0 ? h.length - 1 : t === 1 ? 0 : Math.floor(rnd() * h.length);
        const c = h.col(i);
        expect([c.ts, c.bestBid]).toEqual([kept[i].ts, kept[i].bb]);
        expect(asRows(c)).toEqual(kept[i].rows);
        expect(h.tsAt(i)).toBe(kept[i].ts);
      }
    }
    // both-sides rows did occur
    expect(kept.some((k) => k.rows.some(([, x, y]) => x > 0 && y > 0))).toBe(true);
    for (let i = 0; i < h.length; i++) expect(asRows(h.col(i))).toEqual(kept[i].rows); // sequential
    for (let i = h.length - 1; i >= 0; i--) expect(asRows(h.col(i))).toEqual(kept[i].rows); // backwards
  });

  it('columns already handed out do not change later', () => {
    const h = new HeatmapHistory({ bucketTicks: 1, capacity: 10 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[999, 5]], asks: [[1000, 6]] });
    h.sample(b, 0);
    const first = h.col(0);
    b.loadSnapshot({ ts: 1, bids: [[999, 7]], asks: [[1000, 8]] });
    h.sample(b, 250);
    h.col(1);
    expect(asRows(first)).toEqual([[999, 5, 0], [1000, 0, 6]]);
  });

  it('takes a fraction of the memory on a realistically changing book', () => {
    const rnd = rng(4);
    const h = new HeatmapHistory({ bucketTicks: 1, capacity: 1000, rangeFrac: 0.3 });
    const b = new OrderBook(1);
    const bids: [number, number][] = Array.from({ length: 750 }, (_, k) => [9999 - k, 1 + rnd()]);
    const asks: [number, number][] = Array.from({ length: 750 }, (_, k) => [10_000 + k, 1 + rnd()]);
    b.loadSnapshot({ ts: 0, bids, asks });
    for (let n = 0; n < 640; n++) {
      for (let k = 0; k < 75; k++) (bids[Math.floor(rnd() * 750)][1] = 1 + rnd()), (asks[Math.floor(rnd() * 750)][1] = 1 + rnd());
      b.loadSnapshot({ ts: n, bids, asks });
      h.sample(b, n * 250);
    }
    const plain = 640 * 1500 * 12;
    expect(h.bytes).toBeLessThan(plain / 8);
  });

  it('starts over after a clear', () => {
    const h = new HeatmapHistory({ bucketTicks: 1 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[999, 5]], asks: [[1000, 6]] });
    h.sample(b, 0);
    h.clear();
    expect([h.length, h.bytes, h.firstTs()]).toEqual([0, 0, 0]);
    b.loadSnapshot({ ts: 1, bids: [[99, 1]], asks: [[100, 2]] });
    h.sample(b, 250);
    expect(asRows(h.col(0))).toEqual([[99, 1, 0], [100, 0, 2]]);
  });
});
