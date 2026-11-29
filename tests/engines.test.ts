import { describe, it, expect } from 'vitest';
import { DomEngine } from '../src/engines/dom';
import { TapeEngine, summaryTape } from '../src/engines/tape';
import { OrderBook } from '../src/engines/orderbook';
import { HeatmapHistory } from '../src/engines/heatmap';
import { orderBookImbalance, FlowDetector } from '../src/engines/orderflow';
import { VwapCalc, tpoFromTrades, profileFromTrades } from '../src/engines/profile';
import { TradeStore } from '../src/engines/tradeStore';
import { PaperEngine } from '../src/paper/engine';

describe('DomEngine', () => {
  it('pulling/stacking is net of executions when compensation is on', () => {
    const d = new DomEngine({ compensateTrades: true, pullStackWindowMs: 60_000 });
    d.onTrade(1, 100, 3, -1); // sell aggressor consumes 3 from bid@100
    d.onLevel({ side: 1, pi: 100, prev: 10, next: 5 }, 2); // displayed dropped 5: 3 traded + 2 pulled
    expect(d.pullStackAt(100, 1)).toBe(-2);
    d.onLevel({ side: 1, pi: 100, prev: 5, next: 9 }, 3); // stacking +4
    expect(d.pullStackAt(100, 1)).toBe(2);
  });
  it('without compensation counts raw change', () => {
    const d = new DomEngine({ compensateTrades: false });
    d.onTrade(1, 100, 3, -1);
    d.onLevel({ side: 1, pi: 100, prev: 10, next: 5 }, 2);
    expect(d.pullStackAt(100, 1)).toBe(-5);
  });
  it('rolling window expiry', () => {
    const d = new DomEngine({ pullStackWindowMs: 1000, recentTimeoutMs: 500 });
    d.onLevel({ side: -1, pi: 101, prev: 0, next: 4 }, 0);
    d.onTrade(100, 101, 1, 1);
    d.expire(400);
    expect(d.recentAsk.get(101)).toBe(1);
    d.expire(700);
    expect(d.recentAsk.get(101)).toBeUndefined();
    expect(d.pullStackAt(101, -1)).toBe(4);
    d.expire(1500);
    expect(d.pullStackAt(101, -1)).toBe(0);
  });
  it('current traded resets when price returns after the clear-trades timer, not before', () => {
    const d = new DomEngine({ clearTradesMs: 2500 });
    d.onTrade(1, 100, 2, 1);
    d.onTrade(2, 100, 1, 1);
    d.onTrade(3, 101, 1, 1);
    d.onTrade(1000, 100, 5, 1); // back within 2.5 s → keeps counting (Jigsaw Clear Trades Timer)
    expect(d.curAsk.get(100)).toBe(8);
    d.onTrade(1001, 101, 1, 1);
    d.onTrade(5000, 100, 4, 1); // away > 2.5 s → fresh
    expect(d.curAsk.get(100)).toBe(4);
    expect(d.volAsk.get(100)).toBe(12); // session volume keeps accumulating
  });
  it('snapshot accumulates net changes since the inside last moved, then resets', () => {
    const d = new DomEngine({ snapshotMode: 'delta', compensateTrades: true });
    d.onInside(99, 100);
    d.onLevel({ side: 1, pi: 99, prev: 5, next: 9 }, 1); // +4 stacked on the bid
    d.onTrade(2, 100, 1, 1); // 1 lifted from the ask
    d.onLevel({ side: -1, pi: 100, prev: 3, next: 1 }, 3); // −2: 1 traded + 1 pulled
    expect(d.snapshotAt(99, 1)).toBe(4);
    expect(d.snapshotAt(100, -1)).toBe(-1);
    // power meters: add to bid (+4) and pull from offer (1) are bullish
    const book = { bids: new Map([[99, 9]]), asks: new Map([[100, 1]]), bestBid: 99, bestAsk: 100 };
    const m = d.powerMeters(book, 5);
    expect([m.snapBull, m.snapBear]).toEqual([5, 0]);
    expect([m.tradesBuy, m.tradesSell, m.depthBid, m.depthAsk]).toEqual([1, 0, 9, 1]);
    d.onInside(99, 101); // inside moved → snapshot restarts
    expect(d.snapshotAt(99, 1)).toBe(0);
  });
  it('LTQ accumulates consecutive prints at a price and counts trades; clear above/below', () => {
    const d = new DomEngine({ ltqAccumulate: true });
    d.onTrade(1, 100, 1, 1);
    d.onTrade(2, 100, 2, 1);
    expect(d.ltq.get(100)).toEqual({ qty: 3, side: 1 });
    d.onTrade(3, 101, 1, -1);
    d.onTrade(4, 100, 5, -1);
    expect(d.ltq.get(100)).toEqual({ qty: 5, side: -1 });
    expect(d.tradeCount.get(100)).toBe(3);
    d.onTrade(5, 98, 1, -1);
    d.clearCurrent('below', 99, 100);
    expect(d.curBid.has(98)).toBe(false);
    expect(d.curBid.has(100)).toBe(true);
  });
});

describe('TapeEngine', () => {
  it('reconstructs a sweeping taker order sharing one timestamp', () => {
    const t = new TapeEngine({ reconstruct: true, windowMs: 0 });
    t.onTrade(1000, 100, 1, 'buy');
    t.onTrade(1000, 100.5, 2, 'buy');
    t.onTrade(1000, 101, 1, 'buy');
    t.onTrade(1000, 101, 1, 'sell'); // other side → new print
    t.onTrade(1001, 101, 1, 'sell'); // later ms → new print
    t.flush();
    expect(t.prints.length).toBe(3);
    const p = t.prints[0];
    expect(p.size).toBe(4);
    expect(p.levels).toBe(3);
    expect(p.price).toBeCloseTo((100 + 201 + 101) / 4, 12);
    expect([p.pLo, p.pHi]).toEqual([100, 101]);
  });
  it('raw mode keeps every print', () => {
    const t = new TapeEngine({ reconstruct: false });
    t.onTrade(1, 1, 1, 'buy');
    t.onTrade(1, 1, 1, 'buy');
    expect(t.prints.length).toBe(2);
  });
  it('pace of tape and market balance', () => {
    const t = new TapeEngine();
    for (let i = 0; i < 40; i++) t.onTrade(i * 500, 100, 1, i < 30 ? 'buy' : 'sell');
    const p = t.pace(20_000, 10_000, 20_000);
    expect(p.rate).toBeCloseTo(2, 1);
    expect(p.balance).toBeCloseTo((10 - 10) / 20, 1);
  });
});

describe('Flow detectors', () => {
  it('order-book imbalance', () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 30]], asks: [[100, 10]] });
    expect(orderBookImbalance(b, 5)).toBeCloseTo(0.5, 12);
  });
  it('sweep and large trade are observed events; iceberg is heuristic', () => {
    const fd = new FlowDetector({ largeTradeMin: 5, sweepLevels: 3, icebergMult: 2 });
    fd.onPrint({ ts: 1, price: 100, size: 6, side: 'buy', fills: 3, pLo: 99, pHi: 101, levels: 3, notional: 600 }, Infinity);
    expect(fd.events.map((e) => [e.kind, e.certainty])).toEqual([
      ['large-trade', 'observed'],
      ['sweep', 'observed'],
    ]);
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[100, 2]], asks: [[101, 2]] });
    // 8 units sold into a bid that keeps showing 2 (start visible counted as 2 shown + 2 just executed = 4; 2x → 8) → refilled hidden liquidity
    for (let i = 0; i < 4; i++) fd.onTradeAtLevel(10 + i, 100, 100, 2, 'sell', b);
    const ice = fd.events.find((e) => e.kind === 'iceberg');
    expect(ice?.certainty).toBe('heuristic');
  });
});

describe('Iceberg refill heuristic', () => {
  it('flags a level that is refilled repeatedly right after executions', () => {
    const fd = new FlowDetector({ refillMs: 300, refillCount: 3, icebergMult: 1e9 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[100, 2]], asks: [[101, 2]] });
    for (let k = 0; k < 3; k++) {
      const t = 1000 + k * 1000;
      fd.onTradeAtLevel(t, 100, 100, 2, 'sell', b); // 2 executed at the bid
      fd.onLevel({ side: 1, pi: 100, prev: 0.5, next: 2 }, t + 100, b, 0); // refilled 100 ms later
    }
    const ev = fd.events.filter((e) => e.kind === 'iceberg');
    expect(ev.length).toBe(1);
    expect(ev[0].certainty).toBe('heuristic');
    expect(ev[0].detail).toMatch(/refilled 3/);
  });
  it('ignores size increases long after executions', () => {
    const fd = new FlowDetector({ refillMs: 300, refillCount: 2, icebergMult: 1e9 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[100, 2]], asks: [[101, 2]] });
    fd.onTradeAtLevel(1000, 100, 100, 1, 'sell', b);
    fd.onLevel({ side: 1, pi: 100, prev: 1, next: 3 }, 2000, b, 0);
    fd.onLevel({ side: 1, pi: 100, prev: 3, next: 4 }, 2100, b, 0);
    expect(fd.events.some((e) => e.kind === 'iceberg')).toBe(false);
  });
});

describe('Summary tape', () => {
  it('starts a row per price change with direction and cumulative delta', () => {
    const rows = summaryTape([
      { ts: 1, price: 100, size: 2, side: 1 },
      { ts: 2, price: 100, size: 1, side: -1 },
      { ts: 3, price: 101, size: 3, side: 1 },
      { ts: 4, price: 100, size: 4, side: -1 },
    ]);
    expect(rows.map((r) => [r.price, r.bought, r.sold, r.delta, r.cumDelta, r.dir])).toEqual([
      [100, 2, 1, 1, 1, 0],
      [101, 3, 0, 3, 4, 1],
      [100, 0, 4, -4, 0, -1],
    ]);
  });
});

describe('Stop-run heuristic', () => {
  it('flags a sweep that extends N ticks within the window, not one that stalls', () => {
    const fd = new FlowDetector({ sweepLevels: 3, stopRunTicks: 5, stopRunWindowMs: 2000 });
    fd.onPrint({ ts: 1000, price: 101, size: 2, side: 'buy', fills: 4, pLo: 100, pHi: 103, levels: 4, notional: 0 }, Infinity);
    fd.onTrade(1500, 105, 1); // +2 ticks: not yet
    expect(fd.events.some((e) => e.kind === 'stop-run')).toBe(false);
    fd.onTrade(1800, 108.5, 1); // +5.5 ticks within 0.8 s
    const ev = fd.events.find((e) => e.kind === 'stop-run');
    expect(ev?.certainty).toBe('heuristic');
    expect(ev?.side).toBe('buy');
    // a second sweep that stalls past the window produces nothing
    fd.onPrint({ ts: 5000, price: 99, size: 2, side: 'sell', fills: 4, pLo: 97, pHi: 100, levels: 4, notional: 0 }, Infinity);
    fd.onTrade(9000, 80, 1);
    expect(fd.events.filter((e) => e.kind === 'stop-run').length).toBe(1);
  });
});

describe('Heatmap', () => {
  it('samples book into buckets on interval', () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[100, 1], [95, 2], [91, 3]], asks: [[101, 4], [109, 5]] });
    const h = new HeatmapHistory({ intervalMs: 100, bucketTicks: 10, rangeFrac: 0.5 });
    expect(h.maybeSample(b, 1000)).toBe(true);
    expect(h.maybeSample(b, 1050)).toBe(false);
    const c = h.col(0);
    const m = new Map<number, [number, number]>();
    c.rows.forEach((r, i) => m.set(r, [c.bid[i], c.ask[i]]));
    expect(m.get(9)).toEqual([5, 0]); // 95(2)+91(3) → bucket 9 (90-99)
    expect(m.get(10)).toEqual([1, 9]); // 100 bid; 101,109 asks
  });
  it('ring buffer keeps capacity', () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[100, 1]], asks: [[101, 1]] });
    const h = new HeatmapHistory({ intervalMs: 1, capacity: 3 });
    for (let t = 0; t < 10; t++) h.sample(b, t);
    expect(h.length).toBe(3);
    expect([h.col(0).ts, h.col(2).ts]).toEqual([7, 9]);
    expect(h.lowerBound(8)).toBe(1);
  });
});

describe('VWAP / profiles', () => {
  it('vwap and sd', () => {
    const v = new VwapCalc();
    v.add(10, 1);
    v.add(20, 3);
    expect(v.vwap).toBe(17.5);
    expect(v.sd).toBeCloseTo(Math.sqrt((100 + 3 * 400) / 4 - 17.5 ** 2), 12);
  });
  it('TPO counts periods per price & initial balance', () => {
    const s = new TradeStore(100);
    const P = 30 * 60_000;
    [
      [0, 100],
      [1, 101],
      [P, 101],
      [P + 1, 102],
      [2 * P, 103],
    ].forEach(([ts, p]) => s.push({ ts, price: p, size: 1, side: 'buy' }));
    const t = tpoFromTrades(s, 0, 3 * P, 1, 1, P, 2);
    expect(t.rows.get(101)).toEqual([0, 1]);
    expect(t.periods).toBe(3);
    expect([t.ibLow, t.ibHigh]).toEqual([100, 102]);
    expect(t.singlePrints).toEqual([100, 102, 103]);
    expect(t.poc).toBe(101);
  });
  it('volume profile from trades', () => {
    const s = new TradeStore(10);
    s.push({ ts: 1, price: 100, size: 2, side: 'buy' });
    s.push({ ts: 2, price: 100, size: 1, side: 'sell' });
    s.push({ ts: 3, price: 101, size: 1, side: 'sell' });
    const p = profileFromTrades(s, 0, 10, 1, 1);
    expect(p.poc).toBe(100);
    expect(p.rows.get(100)).toEqual({ row: 100, vol: 3, buy: 2, sell: 1 });
  });
});

describe('PaperEngine', () => {
  const book = () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 2], [98, 5]], asks: [[100, 1], [101, 1], [102, 10]] });
    return b;
  };
  const base = { symbol: 'X', reduceOnly: false, postOnly: false, tif: 'GTC' as const };

  it('market order walks the book with taker fees', () => {
    const p = new PaperEngine({ takerBps: 10, makerBps: 0, startBalance: 10_000 });
    const o = p.place({ ...base, side: 'buy', type: 'market', qty: 1.5 }, book(), 1);
    expect(o.status).toBe('filled');
    expect(o.avgPx).toBeCloseTo((100 + 50.5) / 1.5, 10);
    expect(p.pos('X').qty).toBe(1.5);
    expect(p.balance).toBeCloseTo(10_000 - 150.5 * 0.001, 10);
  });

  it('limit order respects queue ahead', () => {
    const p = new PaperEngine({ makerBps: 0 });
    const b = book();
    const o = p.place({ ...base, side: 'buy', type: 'limit', qty: 1, price: 99 }, b, 1);
    expect(o.queueAhead).toBe(2);
    p.onTrade('X', 2, 99, 1.5, 'sell', b); // consumes queue ahead only
    expect(o.filled).toBe(0);
    p.onTrade('X', 3, 99, 1, 'sell', b); // 0.5 queue + 0.5 to us
    expect(o.filled).toBe(0.5);
    p.onTrade('X', 4, 98, 0.1, 'sell', b); // trades through → fill rest
    expect(o.status).toBe('filled');
  });

  it('post-only rejects crossing limit', () => {
    const p = new PaperEngine();
    const o = p.place({ ...base, side: 'buy', type: 'limit', qty: 1, price: 100, postOnly: true }, book(), 1);
    expect(o.status).toBe('cancelled');
  });

  it('bracket activates OCO children and realised P&L', () => {
    const p = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    p.place({ ...base, side: 'buy', type: 'market', qty: 1, bracket: { tp: 110, sl: 95 } }, b, 1);
    const kids = p.orders.filter((o) => o.parentId);
    expect(kids.length).toBe(2);
    p.onTrade('X', 2, 111, 1, 'buy', b); // through TP
    expect(kids.find((k) => k.type === 'limit')!.status).toBe('filled');
    expect(kids.find((k) => k.type === 'stop')!.status).toBe('cancelled');
    expect(p.pos('X').qty).toBe(0);
    expect(p.pos('X').realized).toBeCloseTo(10, 10);
  });

  it('stop triggers and executes as market', () => {
    const p = new PaperEngine({ takerBps: 0 });
    const b = book();
    p.place({ ...base, side: 'buy', type: 'market', qty: 1 }, b, 1);
    const s = p.place({ ...base, side: 'sell', type: 'stop', qty: 1, stopPx: 99.5, reduceOnly: true }, b, 1);
    expect(s.status).toBe('pending-trigger');
    p.onTrade('X', 2, 99, 1, 'sell', b);
    expect(s.status).toBe('filled');
    expect(s.avgPx).toBe(99);
  });

  it('risk limits reject', () => {
    const p = new PaperEngine({ limits: { maxOrderQty: 1, maxPositionNotional: 1e9, maxDailyLoss: 1e9 } });
    expect(p.place({ ...base, side: 'buy', type: 'market', qty: 2 }, book(), 1).status).toBe('rejected');
  });

  it('funding charges longs on positive rate', () => {
    const p = new PaperEngine({ takerBps: 0, startBalance: 1000 });
    p.place({ ...base, side: 'buy', type: 'market', qty: 1 }, book(), 1);
    p.applyFunding('X', 0.001, 100, 2);
    expect(p.balance).toBeCloseTo(1000 - 0.1, 10);
  });
});

describe('split / merged profile segments', () => {
  it('aligns periods, caps their number and collapses merged ranges', async () => {
    const { splitSegments } = await import('../src/engines/profile');
    const H = 3600_000;
    const segs = splitSegments(10 * H + 5, 14 * H + 10, H, []);
    expect(segs.map((s) => s.from)).toEqual([10, 11, 12, 13, 14].map((x) => x * H));
    // cap keeps the most recent periods
    expect(splitSegments(0, 30 * H, H, [], 24)[0].from).toBe(7 * H);
    // merge 11h..13h → one composite segment
    const m = splitSegments(10 * H, 14 * H + 1, H, [[11 * H, 13 * H]]);
    expect(m.map((s) => [s.from / H, s.to / H, s.periods.length])).toEqual([
      [10, 11, 1],
      [11, 14, 3],
      [14, 15, 1],
    ]);
  });
});


describe('Sierra TPO / VbP extras and DOM Power', () => {
  it('poor highs/lows, IB extensions, profile mean/σ', async () => {
    const { poorExtremes, ibExtensions, profileMeanSd } = await import('../src/engines/profile');
    const rows = new Map<number, number[]>([
      [100, [0, 1]],
      [101, [0]],
      [102, [1, 2]],
    ]);
    const t = { rows, periods: 3, periodMs: 1, t0: 0, poc: 100, vah: 102, val: 100, ibHigh: 101, ibLow: 100, singlePrints: [101], open: 100, close: 102, step: 1 };
    expect(poorExtremes(t)).toEqual({ poorHigh: 102, poorLow: 100 });
    expect(poorExtremes(t, 1)).toEqual({ poorHigh: null, poorLow: null }); // the row next to each extreme is a single print
    // IB spans 100 … top of row 101 = 102 → range 2; 50% → 103 / 99
    expect(ibExtensions(t, [50, 100])).toEqual([
      { pct: 50, up: 103, dn: 99 },
      { pct: 100, up: 104, dn: 98 },
    ]);
    const vp = { rows: new Map([[10, { row: 10, vol: 1, buy: 1, sell: 0 }], [12, { row: 12, vol: 1, buy: 0, sell: 1 }]]), total: 2, poc: 10, vah: 12, val: 10, maxVol: 1, hvn: [], lvn: [], step: 2 };
    const ms = profileMeanSd(vp as any);
    expect(ms.mean).toBe(12); // row centres 11 and 13
    expect(ms.sd).toBe(1);
  });
  it('DOM Power sums bid and ask size within ±frac of mid for each recorded column', async () => {
    const { domPower } = await import('../src/engines/heatmap');
    const { OrderBook } = await import('../src/engines/orderbook');
    const { HeatmapHistory } = await import('../src/engines/heatmap');
    const h = new HeatmapHistory({ intervalMs: 1, capacity: 10, bucketTicks: 1, rangeFrac: 0.5 });
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 2], [90, 5]], asks: [[101, 3], [130, 7]] });
    h.sample(b, 1);
    const dp = domPower(h, 0.05); // ±5% of 100 → 95..105: bid 2, ask 3
    expect([dp.bid[0], dp.ask[0], dp.delta[0]]).toEqual([2, 3, -1]);
    const wide = domPower(h, 0.4);
    expect([wide.bid[0], wide.ask[0]]).toEqual([7, 10]);
  });
});

describe('Sierra VbP peaks/valleys, volume & swing periods, developing VA', () => {
  it('peaks and valleys respect the sensitivity', async () => {
    const { peaksValleys } = await import('../src/engines/profile');
    const vols = [1, 5, 2, 1, 2, 8, 3, 1];
    const vp: any = { rows: new Map(vols.map((v, i) => [i, { row: i, vol: v, buy: v, sell: 0 }])), step: 1 };
    expect(peaksValleys(vp, 1)).toEqual({ peaks: [1, 5], valleys: [3] });
    // sensitivity 2: row 1 (5) is still ≥ rows within ±2 (1,2,1); row 3 (1) vs 5,2,2,8 → valley
    expect(peaksValleys(vp, 2)).toEqual({ peaks: [1, 5], valleys: [3] });
    // sensitivity 4: row 1 (5) < row 5 (8) → no longer a peak
    expect(peaksValleys(vp, 4).peaks).toEqual([5]);
  });
  it('volume segments and swing start', async () => {
    const { volumeSegments, swingStart } = await import('../src/engines/profile');
    const { TradeStore } = await import('../src/engines/tradeStore');
    const st = new TradeStore(100);
    const px = [100, 101, 102, 103, 104, 103, 102, 101, 102, 103];
    px.forEach((p, i) => st.push({ ts: i * 1000, price: p, size: 1, side: 'buy' }));
    const seg = volumeSegments(st, 0, 4);
    expect(seg.map((s) => [s.from, s.vol])).toEqual([
      [0, 4],
      [4000, 4],
      [8000, 2],
    ]);
    // 2 % reversal: 104 → 101 (−2.9 %) confirms the high at t=4000; 101 → 103 (+1.98 %) does not confirm the low
    expect(swingStart(st, 0, 0.02)).toEqual({ t: 4000, price: 104, dir: -1 });
    // 1 % reversal: the low 101 (t=7000) is confirmed by 103 → the current up-leg started at t=7000
    expect(swingStart(st, 0, 0.01)).toEqual({ t: 7000, price: 101, dir: 1 });
  });
  it('developing POC / VA resets each period and grows bar by bar', async () => {
    const { developingValueArea } = await import('../src/engines/deepIndicators');
    const { FootprintEngine } = await import('../src/engines/footprint');
    const f = new FootprintEngine({ spec: { type: 'time', value: 1000 }, tick: 1, group: 1 });
    f.onTrade(0, 100, 5, 1);
    f.onTrade(1000, 101, 2, 1);
    f.onTrade(2000, 101, 4, 1); // cumulative: 100→5, 101→6 → POC moves to 101
    f.onTrade(10_000, 105, 1, 1); // new period (reset 10 s)
    const d = developingValueArea(f.bars, 10_000, 0.7, 1);
    expect(d.map((x) => x.poc)).toEqual([100, 100, 101, 105]);
  });
});

describe('Big Trades (MotiveWave)', () => {
  it('merges same price + aggressor inside the window and assigns tiers', async () => {
    const { bigTrades } = await import('../src/engines/tape');
    const { TradeStore } = await import('../src/engines/tradeStore');
    const st = new TradeStore(100);
    const add = (ts: number, price: number, size: number, side: 'buy' | 'sell') => st.push({ ts, price, size, side });
    add(0, 100, 3, 'buy');
    add(50, 100, 4, 'buy'); // merged (same price, same side, within 100 ms) → 7
    add(60, 100, 9, 'sell'); // other side → separate
    add(80, 101, 0.5, 'buy'); // below the smallest tier → dropped
    add(500, 100, 2, 'buy'); // outside the window → new group, 2 < 5 → dropped
    add(600, 102, 30, 'buy');
    const r = bigTrades(st, 0, 1e9, 100, [5, 10, 25]);
    expect(r.map((b) => [b.t, b.price, b.side, b.size, b.prints, b.tier])).toEqual([
      [0, 100, 1, 7, 2, 0],
      [60, 100, -1, 9, 1, 0],
      [600, 102, 1, 30, 1, 2],
    ]);
  });
});

describe('DOM Pro range-reset split profile', () => {
  it('accumulates sold/bought per price and resets when the range exceeds N ticks', async () => {
    const { RangeProfile } = await import('../src/engines/dom');
    const r = new RangeProfile(3);
    r.add(0, 100, 1, 1);
    r.add(1, 101, 2, -1);
    r.add(2, 103, 1, 1); // range 3 → still inside
    expect([r.buy.get(100), r.sell.get(101), r.buy.get(103), r.resets]).toEqual([1, 2, 1, 0]);
    r.add(3, 104, 5, -1); // range would be 4 > 3 → reset, then add
    expect([r.resets, r.buy.size, r.sell.get(104), r.since]).toEqual([1, 0, 5, 3]);
    const never = new RangeProfile(0);
    for (let i = 0; i < 50; i++) never.add(i, 100 + i, 1, 1);
    expect([never.resets, never.buy.size]).toEqual([0, 50]);
  });
});

describe('paper theo (breakeven) price', () => {
  it('is the exit price where realized + fees + funding + exit fee net to zero', async () => {
    const { PaperEngine } = await import('../src/paper/engine');
    const { OrderBook } = await import('../src/engines/orderbook');
    const pe = new PaperEngine({ takerBps: 10, makerBps: 0, startBalance: 100_000 });
    const b = new OrderBook(0.1);
    b.loadSnapshot({ ts: 0, bids: [[99.9, 100]], asks: [[100, 100]] });
    pe.place({ symbol: 'X', side: 'buy', type: 'market', qty: 2, reduceOnly: false, postOnly: false, tif: 'IOC' }, b, 0);
    const pos = pe.positions.get('X')!;
    const theo = pe.theoPrice('X');
    // entry fee 2·100·0.001 = 0.2; close at theo: 2·(theo − 100) − 2·theo·0.001 − 0.2 = 0
    expect(2 * (theo - pos.avgPx) - 2 * theo * 0.001 - pos.fees + pos.realized - pos.funding).toBeCloseTo(0, 9);
    expect(theo).toBeGreaterThan(100);
    expect(Number.isNaN(pe.theoPrice('none'))).toBe(true);
  });
});
