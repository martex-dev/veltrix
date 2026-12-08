import { describe, expect, it } from 'vitest';
import { HeatmapHistory } from '../src/engines/heatmap';
import { OrderBook } from '../src/engines/orderbook';
import { HeatRaster, shapeColumn } from '../src/engines/heatRaster';
import { TradeStore } from '../src/engines/tradeStore';
import { AnchoredVwap, changeCorrelation, midSeries, pocOf, regionEvents } from '../src/engines/heatTools';

const trade = (ts: number, price: number, size: number, side: 'buy' | 'sell' = 'buy') => ({ ts, price, size, side });
const bookOf = (bids: [number, number][], asks: [number, number][]) => {
  const b = new OrderBook(1);
  b.loadSnapshot({ ts: 0, bids, asks });
  return b;
};

describe('anchored VWAP', () => {
  it('starts at the anchor, weights by volume and keeps one point per second', () => {
    const s = new TradeStore(100);
    s.push(trade(500, 999, 50));
    s.push(trade(1000, 100, 1));
    s.push(trade(1500, 104, 3));
    s.push(trade(2100, 100, 4));
    const a = new AnchoredVwap();
    const p = a.update(s, 1000);
    expect(p.map((x) => x.t)).toEqual([1500, 2100]);
    expect(p[0].vwap).toBeCloseTo(103);
    expect(p[0].sd).toBeCloseTo(Math.sqrt(3)); // (9·1 + 1·3)/4
    expect(p[1].vwap).toBeCloseTo(101.5);
    expect(a.from).toBe(1000);
  });
  it('reads new trades once, also after the ring has wrapped, and restarts when the anchor moves', () => {
    const s = new TradeStore(8);
    const a = new AnchoredVwap();
    let pv = 0,
      v = 0;
    for (let i = 0; i < 30; i++) {
      s.push(trade(i * 1000, 100 + i, 1 + (i % 3)));
      pv += (100 + i) * (1 + (i % 3));
      v += 1 + (i % 3);
      a.update(s, 0);
    }
    expect(a.pts[29].vwap).toBeCloseTo(pv / v);
    expect(a.update(s, 29_000)).toHaveLength(1);
    expect(a.pts[0].vwap).toBe(129);
  });
});

describe('depth shaping', () => {
  const c = { rows: Int32Array.from([8, 9, 10, 11, 12]), bid: Float32Array.from([4, 2, 1, 0, 0]), ask: Float32Array.from([0, 0, 0, 3, 5]) };
  it('adds sizes up from the touch outwards', () => expect([...shapeColumn(c, 0, true)]).toEqual([7, 3, 1, 3, 8]));
  it('keeps the nearest rows of each side', () => {
    expect([...shapeColumn(c, 1, false)]).toEqual([0, 0, 1, 3, 0]);
    expect([...shapeColumn(c, 2, true)]).toEqual([0, 3, 1, 3, 8]);
  });
  it('a raster with a depth limit repaints when the limit changes', () => {
    const h = new HeatmapHistory({ bucketTicks: 1, rangeFrac: 0.5 });
    h.sample(bookOf([[100, 1], [99, 2], [98, 4]], [[101, 3], [102, 5]]), 1000);
    const r = new HeatRaster();
    const v = { hm: h, W: 4, H: 10, k: 0.001, t0: 1000, piTop: 105, ppt: 1, depthLast: false, now: 5000 };
    const rows = () => Array.from({ length: 10 }, (_, y) => r.at(0, y));
    r.update(v);
    expect(rows().filter((x) => x > 0).sort()).toEqual([1, 2, 3, 4, 5]);
    r.update({ ...v, levels: 1 });
    expect(rows().filter((x) => x > 0).sort()).toEqual([1, 3]);
    r.update({ ...v, cumulative: true });
    expect(rows().filter((x) => x > 0).sort()).toEqual([1, 3, 3, 7, 8]);
  });
});

describe('colouring', () => {
  const r = new HeatRaster();
  r.W = 1;
  r.H = 5;
  r.buf = Float32Array.from([0, 0, 9, 0, 1]);
  const lut = Uint32Array.from({ length: 11 }, (_, i) => i);
  const col = (floor: number, smooth: number) => {
    const o = new Uint32Array(5);
    r.colour(o, 10, lut, 99, floor, smooth);
    return [...o];
  };
  it('hides sizes at or below the lower cut-off', () => {
    expect(col(0, 0)).toEqual([99, 99, 9, 99, 1]);
    expect(col(1, 0)).toEqual([99, 99, 9, 99, 99]);
  });
  it('smooths vertically, averaging over the rows that exist', () => expect(col(0, 1)).toEqual([99, 3, 3, 3, 0]));
});

describe('events list', () => {
  const h = new HeatmapHistory({ bucketTicks: 1, rangeFrac: 0.5 });
  h.sample(bookOf([[100, 1]], [[101, 3]]), 1000);
  h.sample(bookOf([[100, 4]], [[101, 3]]), 1250);
  h.sample(bookOf([[99, 2]], [[100, 5], [101, 1]]), 1500);
  const s = new TradeStore(10);
  s.push(trade(900, 100, 9));
  s.push(trade(1300, 101, 2));
  s.push(trade(1400, 150, 7));
  const r = regionEvents(s, h, 1, 1000, 2000, 98, 102);
  it('lists trades in the box and the changes between book samples, in time order', () => {
    expect(r.events.map((e) => e.t)).toEqual([1250, 1300, 1500, 1500, 1500]);
    expect(r.events[0]).toEqual({ t: 1250, kind: 'depth', side: 'bid', price: 100, size: 4, change: 3 });
    expect(r.events[1]).toEqual({ t: 1300, kind: 'trade', side: 'buy', price: 101, size: 2 });
    const d = r.events.filter((e) => e.kind === 'depth' && e.t === 1500).map((e) => `${e.side}${e.price}:${e.size}:${e.change}`).sort();
    expect(d).toEqual(['ask100:5:5', 'ask101:1:-2', 'bid99:2:2']);
    expect(r.truncated).toBe(false);
  });
  it('says when the list was cut off', () => expect(regionEvents(s, h, 1, 0, 2000, 98, 102, 1).truncated).toBe(true));
});

describe('second instrument', () => {
  it('samples the mid price at most once per step', () => {
    const h = new HeatmapHistory({ bucketTicks: 1, rangeFrac: 0.5 });
    for (let i = 0; i < 8; i++) h.sample(bookOf([[100 + i, 1]], [[102 + i, 1]]), 1000 + i * 250);
    expect(midSeries(h, 0.5, 0, 1e9, 1000)).toEqual({ t: [1000, 2000], p: [50.5, 52.5] });
  });
  it('correlates changes over the steps both have', () => {
    const t = Array.from({ length: 50 }, (_, i) => i * 1000);
    const a = t.map((_, i) => 100 + Math.sin(i * 1.3));
    const b = a.map((x) => Math.pow(x, 2));
    expect(changeCorrelation({ t, p: a }, { t, p: b }, 1000).r).toBeCloseTo(1);
    expect(changeCorrelation({ t, p: a }, { t, p: a.map((x) => 1 / x) }, 1000).r).toBeCloseTo(-1);
    expect(changeCorrelation({ t, p: a }, { t: t.slice(0, 20), p: b.slice(0, 20) }, 1000).n).toBe(19);
    expect(changeCorrelation({ t, p: a }, { t: [], p: [] }, 1000).r).toBeNaN();
  });
});

it('point of control of a time range', () => {
  const s = new TradeStore(10);
  for (const [t, p, v] of [[0, 90, 99], [1, 100, 2], [2, 101, 3], [3, 100, 2], [9, 101, 50]]) s.push(trade(t, p, v));
  expect(pocOf(s, 1, 5, 1)).toBe(100);
  expect(pocOf(s, 20, 30, 1)).toBeNaN();
});
