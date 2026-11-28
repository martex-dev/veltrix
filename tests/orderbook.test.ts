import { describe, it, expect } from 'vitest';
import { OrderBook, DepthSync } from '../src/engines/orderbook';

describe('OrderBook', () => {
  it('loads snapshot, tracks best bid/ask and applies diffs', () => {
    const b = new OrderBook(0.1);
    b.loadSnapshot({ ts: 1, bids: [[100, 1], [99.9, 2], [99.5, 5]], asks: [[100.1, 1.5], [100.3, 3]] });
    expect(b.toPrice(b.bestBid)).toBe(100);
    expect(b.toPrice(b.bestAsk)).toBe(100.1);
    expect(b.spreadTicks()).toBe(1);
    b.apply({ ts: 2, bids: [[100, 0]], asks: [[100.1, 0], [100.2, 4]] });
    expect(b.toPrice(b.bestBid)).toBe(99.9);
    expect(b.toPrice(b.bestAsk)).toBe(100.2);
    expect(b.size(-1, b.toPi(100.2))).toBe(4);
  });

  it('reports level changes with prev/next', () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 1, bids: [[10, 5]], asks: [[11, 5]] });
    const ch: any[] = [];
    b.apply({ ts: 2, bids: [[10, 3]], asks: [] }, (c) => ch.push(c));
    expect(ch).toEqual([{ side: 1, pi: 10, prev: 5, next: 3 }]);
  });

  it('never stays crossed', () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 1, bids: [[10, 5]], asks: [[11, 5]] });
    b.apply({ ts: 2, bids: [[12, 1]], asks: [] });
    expect(b.bestBid).toBeLessThan(b.bestAsk);
  });

  it('simulates market order by walking depth', () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 1, bids: [[99, 1]], asks: [[100, 1], [101, 2], [105, 10]] });
    const r = b.simulateMarket('buy', 2.5);
    expect(r.filled).toBe(2.5);
    expect(r.vwap).toBeCloseTo((100 * 1 + 101 * 1.5) / 2.5, 10);
    expect(r.levels).toBe(2);
  });
});

describe('DepthSync (Binance procedure)', () => {
  it('spot: drops stale diffs, requires straddle, then contiguous', () => {
    const s = new DepthSync('spot');
    const mk = (U: number, u: number) => ({ ts: 0, bids: [], asks: [], firstSeq: U, lastSeq: u });
    s.onDiff(mk(95, 99));
    s.onDiff(mk(100, 103));
    s.onDiff(mk(104, 106));
    const r = s.onSnapshot(101); // lastUpdateId = 101 → first must have U<=102<=u
    expect(r.ok).toBe(true);
    expect(r.apply.map((d) => d.firstSeq)).toEqual([100, 104]);
    expect(s.onDiff(mk(107, 110))).toBe('apply');
    expect(s.onDiff(mk(105, 108))).toBe('stale');
    expect(s.onDiff(mk(120, 125))).toBe('gap');
    expect(s.gaps).toBe(1);
    expect(s.isSynced).toBe(false);
  });

  it('spot: rejects when buffer does not straddle snapshot', () => {
    const s = new DepthSync('spot');
    s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 200, lastSeq: 210 });
    expect(s.onSnapshot(150).ok).toBe(false);
  });

  it('futures: uses pu == previous u', () => {
    const s = new DepthSync('futures');
    s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 90, lastSeq: 105, prevSeq: 89 });
    expect(s.onSnapshot(100).ok).toBe(true);
    expect(s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 106, lastSeq: 110, prevSeq: 105 })).toBe('apply');
    expect(s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 113, lastSeq: 115, prevSeq: 112 })).toBe('gap');
  });

  it('futures: snapshot newer than every buffered diff → next live diff validated by straddle, not pu', () => {
    const s = new DepthSync('futures');
    s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 90, lastSeq: 95, prevSeq: 89 });
    const r = s.onSnapshot(100); // buffer entirely older → nothing to apply
    expect(r.ok).toBe(true);
    expect(r.apply.length).toBe(0);
    // first live diff straddles 100 but its pu (97) != 100 — must still apply
    expect(s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 98, lastSeq: 104, prevSeq: 97 })).toBe('apply');
    expect(s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 105, lastSeq: 109, prevSeq: 104 })).toBe('apply');
    expect(s.gaps).toBe(0);
  });
  it('spot: snapshot newer than buffer → stale diffs skipped, straddling diff applied', () => {
    const s = new DepthSync('spot');
    expect(s.onSnapshot(50).ok).toBe(true);
    expect(s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 40, lastSeq: 50 })).toBe('stale');
    expect(s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 51, lastSeq: 55 })).toBe('apply');
    expect(s.onDiff({ ts: 0, bids: [], asks: [], firstSeq: 56, lastSeq: 60 })).toBe('apply');
  });
});
