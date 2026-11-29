import { describe, it, expect } from 'vitest';
import { absorptionMarks, sweepMarks, liquidityTracker, accumulate, autoThreshold, stopsIcebergsSeries } from '../src/engines/bookmapAddons';
import { TradeStore } from '../src/engines/tradeStore';
import { HeatmapHistory } from '../src/engines/heatmap';
import { OrderBook } from '../src/engines/orderbook';

function store(rows: [number, number, number, 'buy' | 'sell'][]) {
  const s = new TradeStore(1000);
  for (const [ts, price, size, side] of rows) s.push({ ts, price, size, side });
  return s;
}

describe('Bookmap Absorption / Sweeps', () => {
  const s = store([
    [0, 100, 3, 'sell'],
    [100, 100, 4, 'sell'], // 7 at 100 within 500 ms → absorption (sell side, buyers absorbing)
    [150, 101, 2, 'buy'],
    [200, 102, 2, 'buy'],
    [250, 103, 3, 'buy'], // buys: 7 over 3 levels within 500 ms → sweep
    [2000, 100, 6, 'sell'], // new window at 100: 6 < 7 → nothing
  ]);
  it('absorption: per price and side, threshold within the window', () => {
    const m = absorptionMarks(s, 0, 1e9, 500, 7);
    expect(m.map((x) => [x.t, x.side, x.price, x.vol])).toEqual([[100, -1, 100, 7]]);
  });
  it('sweeps: all prices together, minimum distinct levels', () => {
    const m = sweepMarks(s, 0, 1e9, 500, 7, 3);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ side: 1, lo: 101, hi: 103, vol: 7, levels: 3, t: 250 });
    expect(m[0].price).toBeCloseTo((101 * 2 + 102 * 2 + 103 * 3) / 7, 10);
    expect(sweepMarks(s, 0, 1e9, 500, 7, 4)).toHaveLength(0); // only 3 levels
  });
  it('automatic threshold = multiplier × SD of window volumes', () => {
    const t = store(Array.from({ length: 20 }, (_, i) => [i * 1000, 100, i % 2 ? 1 : 3, 'buy'] as [number, number, number, 'buy']));
    // window volumes alternate 3,1 → σ = 1
    expect(autoThreshold(t, 20_000, 60_000, 1000, 2.5, true)).toBeCloseTo(2.5, 10);
  });
});

describe('Bookmap Liquidity Tracker', () => {
  it('weights by 2^(−distance/halflife) from the touch; money and average options', () => {
    const h = new HeatmapHistory({ intervalMs: 1, capacity: 10, bucketTicks: 1, rangeFrac: 0.5 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 4], [97, 8]], asks: [[101, 2], [103, 2]] });
    h.sample(b, 1);
    const lt = liquidityTracker(h, 2, 1);
    // bid: 4·1 + 8·2^(−2/2) = 8 ; ask: 2·1 + 2·0.5 = 3
    expect(lt.bid[0]).toBeCloseTo(8, 10);
    expect(lt.ask[0]).toBeCloseTo(3, 10);
    expect(lt.imb[0]).toBeCloseTo(5 / 11, 10);
    const avg = liquidityTracker(h, 2, 1, { average: true });
    expect(avg.bid[0]).toBeCloseTo(8 / 1.5, 10);
    const money = liquidityTracker(h, 2, 1, { money: true });
    expect(money.ask[0]).toBeCloseTo(2 * 101 + 2 * 103 * 0.5, 10);
  });
});

describe('Bookmap Stops & Icebergs accumulation modes', () => {
  const ev = [
    { t: 0, v: 5 },
    { t: 1000, v: 3 },
    { t: 2000, v: -4 },
    { t: 5000, v: 2 },
  ];
  it('sum, reset, sliding, same-side, exponential', () => {
    expect(accumulate(ev, 'sum', 0)).toEqual([5, 8, 4, 6]);
    expect(accumulate(ev, 'reset', 2000)).toEqual([5, 8, -4, 2]);
    expect(accumulate(ev, 'sliding', 1500)).toEqual([5, 8, -1, 2]);
    expect(accumulate(ev, 'same-side', 0)).toEqual([5, 8, -4, 2]);
    const e = accumulate(ev, 'exp', 1000);
    expect(e[1]).toBeCloseTo(5 * 0.5 + 3, 10);
    expect(e[3]).toBeCloseTo(((5 * 0.5 + 3) * 0.5 - 4) * Math.pow(0.5, 3) + 2, 10);
  });
  it('signs stops by aggressor and icebergs by the aggressors trading into them', () => {
    const r = stopsIcebergsSeries([
      { id: 1, ts: 1, kind: 'stop-run', side: 'sell', price: 1, size: 12, vol: 7, certainty: 'heuristic', detail: '' },
      { id: 2, ts: 2, kind: 'iceberg', side: 'ask', price: 1, size: 3, certainty: 'heuristic', detail: '' },
      { id: 3, ts: 3, kind: 'iceberg', side: 'bid', price: 1, size: 2, certainty: 'heuristic', detail: '' },
    ]);
    expect(r.stops).toEqual([{ t: 1, v: -7 }]);
    expect(r.ice).toEqual([
      { t: 2, v: 3 },
      { t: 3, v: -2 },
    ]);
  });
});

describe('Bookmap Liquidity Marker / Outside Liquidity', () => {
  it('marks size changes within the window, once per change, filtered near the BBO, top N', async () => {
    const { liquidityChanges } = await import('../src/engines/bookmapAddons');
    const h = new HeatmapHistory({ intervalMs: 1, capacity: 100, bucketTicks: 1, rangeFrac: 0.5 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 1], [90, 10]], asks: [[101, 1], [110, 5]] });
    h.sample(b, 0);
    h.sample(b, 2000);
    b.apply({ ts: 3000, bids: [[90, 40]], asks: [[110, 0], [101, 9]] }); // +30 at 90, −5 at 110, +8 at 101 (next to BBO)
    for (const t of [6000, 7000, 8000]) h.sample(b, t);
    const all = liquidityChanges(h, 0, 1e9, { windowMs: 5000, bboLevels: 2 });
    expect(all.map((x) => [x.row, x.change])).toEqual([
      [90, 30],
      [110, -5],
    ]); // 101 is within 2 levels of the BBO; each change reported once
    expect(liquidityChanges(h, 0, 1e9, { windowMs: 5000, bboLevels: 2, topN: 1 }).map((x) => x.row)).toEqual([90]);
    expect(liquidityChanges(h, 0, 1e9, { windowMs: 5000, bboLevels: 2, dec: false }).map((x) => x.row)).toEqual([90]);
    expect(liquidityChanges(h, 0, 1e9, { windowMs: 5000, bboLevels: 0, minChange: 9 }).map((x) => x.row)).toEqual([90]);
  });
  it('max liquidity levels and outside liquidity', async () => {
    const { maxLiquidityLevels, outsideLiquidity } = await import('../src/engines/bookmapAddons');
    expect(maxLiquidityLevels([[1, 5], [2, 9], [3, 1], [4, 7]], 2, 2)).toEqual([[2, 9], [4, 7]]);
    const h = new HeatmapHistory({ intervalMs: 1, capacity: 10, bucketTicks: 1, rangeFrac: 0.5 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 1], [95, 4], [90, 8]], asks: [[101, 2], [106, 3], [112, 6]] });
    h.sample(b, 1);
    const c = h.col(0);
    // visible range 96..104: asks above 104 → 3 + 6 ; bids below 96 → 4 + 8
    expect(outsideLiquidity(c, 1, 96, 104)).toEqual({ ask: 9, bid: 12, diff: 3 });
    // include the visible levels: counting starts at the best bid/ask
    expect(outsideLiquidity(c, 1, 96, 104, { includeVisible: true })).toEqual({ ask: 11, bid: 13, diff: 2 });
    const hl = outsideLiquidity(c, 1, 96, 104, { includeVisible: true, halflife: 5 });
    expect(hl.ask).toBeCloseTo(2 + 3 * Math.pow(2, -5 / 5) + 6 * Math.pow(2, -11 / 5), 10);
  });
});

describe('Bookmap Trade Impact (order-level)', () => {
  it('groups fills by taker order and classes tapes by the resting orders hit', async () => {
    const { TradeImpactTracker } = await import('../src/engines/bookmapAddons');
    const out: any[] = [];
    const tr = new TradeImpactTracker(5, 10, 2, (t) => out.push(t));
    // tape 1: buy taker A hits 3 small makers → fragmented (fragN = 2)
    tr.fill('A', 'm1', 0, 100, 2, 1, { size: 2, exec: 0 });
    tr.fill('A', 'm2', 0, 101, 2, 1, { size: 3, exec: 0 });
    tr.fill('A', 'm3', 1, 102, 2, 1);
    // tape 2: sell taker B hits a large order (12) for 7 → survived with 5 left
    tr.fill('B', 'L1', 5, 99, 7, -1, { size: 12, exec: 0, placed: 0 });
    // tape 3: taker C finishes L1 (5 left) → consumed
    tr.fill('C', 'L1', 9, 99, 5, -1, { size: 12, exec: 7 });
    // tape 4: below the volume threshold → not reported
    tr.fill('D', 'm9', 10, 99, 1, 1);
    tr.flush();
    expect(out.map((t) => [t.cls, t.side, t.volume, t.fills, t.makers])).toEqual([
      ['fragmented', 1, 6, 3, 3],
      ['large-survived', -1, 7, 1, 1],
      ['large-consumed', -1, 5, 1, 1],
    ]);
    expect(out[0].vwap).toBeCloseTo(101, 10);
    expect(out[1].large).toEqual({ size: 12, filled: 7, remaining: 5, age: 5 });
    expect(out[2].large.remaining).toBe(0);
  });
  it('a tape hitting few small orders is concentrated', async () => {
    const { TradeImpactTracker } = await import('../src/engines/bookmapAddons');
    const out: any[] = [];
    const tr = new TradeImpactTracker(1, 100, 20, (t) => out.push(t));
    tr.fill('X', 'a', 0, 100, 3, 1, { size: 3, exec: 0 });
    tr.fill('X', 'b', 0, 100, 3, 1, { size: 4, exec: 0 });
    tr.flush();
    expect(out[0].cls).toBe('concentrated');
  });
});
