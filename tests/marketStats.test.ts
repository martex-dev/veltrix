import { describe, expect, it } from 'vitest';
import { classOf, cvdBySize, forOrders, frequency, niceEdges, sizeTable, tapeSpeed } from '../src/engines/marketStats';
import { TradeStore } from '../src/engines/tradeStore';

const store = (rows: [number, number, number, 'buy' | 'sell'][]) => {
  const s = new TradeStore(100);
  for (const [ts, price, size, side] of rows) s.push({ ts, price, size, side });
  return s;
};
const st = store([
  [1000, 100, 1, 'buy'],
  [1000, 102, 3, 'buy'],
  [1000, 102, 1, 'sell'],
  [2500, 101, 0.5, 'sell'],
  [9000, 103, 10, 'sell'],
]);

describe('orders from fills', () => {
  it('joins fills with the same time and aggressor, only when asked', () => {
    const a: number[] = [];
    forOrders(st, 0, 1e9, true, (o) => a.push(o.size));
    expect(a).toEqual([4, 1, 0.5, 10]);
    const b: number[] = [];
    forOrders(st, 1001, 8999, false, (o) => b.push(o.size));
    expect(b).toEqual([0.5]);
  });
});

describe('size classes', () => {
  it('1-2-5 bounds between the median and the large end, at most eight', () => {
    const e = niceEdges(Array.from({ length: 1000 }, (_, i) => 0.01 + i * 0.05));
    expect(e[0]).toBe(0);
    expect(e.length).toBeLessThanOrEqual(8);
    expect(e).toEqual([...e].sort((x, y) => x - y));
    for (const x of e.slice(1)) expect([1, 2, 5]).toContain(+x.toExponential()[0]);
    expect(niceEdges([])).toEqual([0]);
    expect(niceEdges(Array.from({ length: 5000 }, (_, i) => Math.pow(10, (i / 5000) * 8 - 4))).length).toBeLessThanOrEqual(8);
  });
  it('a size on a bound belongs to the class above', () => expect([0, 0.99, 1, 4.9, 5, 99].map((x) => classOf([0, 1, 5], x))).toEqual([0, 0, 1, 1, 2, 2]));
  it('the table splits volume by aggressor and weights the price', () => {
    const r = sizeTable(st, 0, 1e9, [0, 1, 5], true);
    expect(r.map((x) => [x.n, x.buyN, x.buy, x.sell])).toEqual([[1, 0, 0, 0.5], [2, 1, 4, 1], [1, 0, 0, 10]]);
    expect(r[1].vwap).toBeCloseTo((100 + 306 + 102) / 5);
    expect(sizeTable(st, 5e8, 1e9, [0], true)[0].vwap).toBeNaN();
  });
  it('cumulative delta per class; the classes add up to the total', () => {
    const r = cvdBySize(st, 0, 10_000, [0, 1, 5], 5000, true);
    expect(r.cvd).toEqual([[-0.5, -0.5], [3, 3], [0, -10]]);
    expect(r.t).toEqual([5000, 10_000]);
    expect(r.price).toEqual([101, 103]);
  });
});

it('speed of tape on a fixed clock grid', () => {
  expect(tapeSpeed(st, 1500, 9500, 5000)).toEqual([
    { t: 0, buy: 4, sell: 1.5, n: 4 },
    { t: 5000, buy: 0, sell: 10, n: 1 },
  ]);
});

it('frequency table: every value counted once, the largest in the last range', () => {
  const f = frequency([0, 1, 2, 3, 4, NaN], [true, false, true, true, false, true], 2);
  expect(f).toEqual([{ from: 0, to: 2, n: 2, up: 1 }, { from: 2, to: 4, n: 3, up: 2 }]);
  const tail = frequency([...Array.from({ length: 200 }, (_, i) => i), 1e6], Array(201).fill(true), 10);
  expect([tail[0].from, tail[9].to]).toEqual([0, 1e6]);
  expect(tail[1].to - tail[1].from).toBeLessThan(25);
  expect(tail.reduce((a, r) => a + r.n, 0)).toBe(201);
  expect(frequency([5, 5], [true, true], 10)).toHaveLength(1);
  expect(frequency([NaN], [true], 10)).toEqual([]);
});
