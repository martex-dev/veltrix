import { describe, it, expect } from 'vitest';
import { BybitFeed, OkxFeed, CoinbaseFeed, mboFromL3 } from '../src/data/venues';
import { AggregateFeed } from '../src/data/aggregate';
import { MarketSession } from '../src/data/session';
import { provenance } from '../src/data/provenance';
import type { Instrument, DepthSnapshot, DepthDiff, Trade } from '../src/core/types';

const I = (id: string, tick: number, mult = 1): Instrument => ({ id, exchange: 'x', symbol: id.split(':')[1], base: 'BTC', quote: 'USDT', type: 'perp', tickSize: tick, lotSize: 0.001, multiplier: mult });

function capture() {
  const out = { snaps: [] as DepthSnapshot[], diffs: [] as DepthDiff[], trades: [] as Trade[], liqs: [] as any[], marks: [] as any[] };
  return { out, h: { onSnapshot: (s: DepthSnapshot) => out.snaps.push(s), onDiff: (d: DepthDiff) => out.diffs.push(d), onTrade: (t: Trade) => out.trades.push(t), onLiquidation: (l: any) => out.liqs.push(l), onMark: (m: any) => out.marks.push(m) } };
}

describe('Bybit connector', () => {
  it('snapshot, contiguous deltas, gap detection, taker side, liquidation side', () => {
    const { out, h } = capture();
    const f = new BybitFeed(I('BYBIT:BTCUSDT', 0.1), h) as any;
    f.onMessage({ topic: 'orderbook.200.BTCUSDT', type: 'snapshot', ts: 1, data: { b: [['100.0', '1.5']], a: [['100.1', '2']], u: 10 } }, 1);
    f.onMessage({ topic: 'orderbook.200.BTCUSDT', type: 'delta', ts: 2, data: { b: [['100.0', '0']], a: [], u: 11 } }, 2);
    f.onMessage({ topic: 'orderbook.200.BTCUSDT', type: 'delta', ts: 3, data: { b: [], a: [['100.2', '1']], u: 13 } }, 3); // gap
    expect(out.snaps[0].bids).toEqual([[100, 1.5]]);
    expect(out.diffs.length).toBe(1);
    expect(provenance.get('BYBIT:BTCUSDT:depth')!.gaps).toBeGreaterThan(0);
    f.onMessage({ topic: 'publicTrade.BTCUSDT', data: [{ T: 5, S: 'Sell', v: '0.2', p: '100.0', i: 'a' }] }, 5);
    expect(out.trades[0]).toMatchObject({ side: 'sell', size: 0.2, price: 100 });
    f.onMessage({ topic: 'allLiquidation.BTCUSDT', data: [{ T: 6, S: 'Buy', v: '1', p: '99' }] }, 6);
    expect(out.liqs[0].side).toBe('sell'); // long liquidated → sell order
  });
});

describe('OKX connector', () => {
  it('converts contracts to base units, keeps order counts, checks seqId chain', () => {
    const { out, h } = capture();
    const f = new OkxFeed(I('OKX:BTC-USDT-SWAP', 0.1, 0.01), h) as any;
    f.onMessage({ arg: { channel: 'books' }, action: 'snapshot', data: [{ bids: [['100.0', '250', '0', '7']], asks: [['100.1', '100', '0', '3']], ts: '1', seqId: 5, prevSeqId: -1 }] }, 1);
    expect(out.snaps[0].bids[0]).toEqual([100, 2.5, 7]);
    f.onMessage({ arg: { channel: 'books' }, action: 'update', data: [{ bids: [['100.0', '0', '0', '0']], asks: [], ts: '2', seqId: 9, prevSeqId: 5 }] }, 2);
    expect(out.diffs.length).toBe(1);
    f.onMessage({ arg: { channel: 'books' }, action: 'update', data: [{ bids: [], asks: [], ts: '3', seqId: 12, prevSeqId: 10 }] }, 3);
    expect(out.diffs.length).toBe(1); // broken chain → not applied, resubscribe
    f.onMessage({ arg: { channel: 'trades' }, data: [{ tradeId: '1', ts: '4', px: '100.0', sz: '30', side: 'buy' }] }, 4);
    expect(out.trades[0]).toMatchObject({ side: 'buy', size: 0.3 });
  });
});

describe('Coinbase connector', () => {
  it('inverts maker side to aggressor side and parses L2 batches', () => {
    const { out, h } = capture();
    const f = new CoinbaseFeed({ ...I('COINBASE:BTC-USD', 0.01), type: 'spot' }, h) as any;
    f.onMessage({ type: 'snapshot', bids: [['100.00', '1']], asks: [['100.01', '2']] }, 1);
    f.onMessage({ type: 'l2update', time: '2026-01-01T00:00:00Z', changes: [['buy', '100.00', '0.5'], ['sell', '100.02', '1']] }, 2);
    expect(out.diffs[0].bids).toEqual([[100, 0.5]]);
    expect(out.diffs[0].asks).toEqual([[100.02, 1]]);
    f.onMessage({ type: 'match', trade_id: 10, time: '2026-01-01T00:00:01Z', price: '100.00', size: '0.1', side: 'buy' }, 3);
    expect(out.trades[0].side).toBe('sell'); // maker was the buyer → aggressor sold
  });
  it('attributes public matches to known resting orders from the L3 snapshot', () => {
    const fills: any[] = [];
    const f = new CoinbaseFeed({ ...I('COINBASE:BTC-USD', 0.01), type: 'spot' }, { onSnapshot() {}, onDiff() {}, onTrade() {}, onMakerFill: (e) => fills.push(e) }) as any;
    const bids: [string, string, string][] = Array.from({ length: 200 }, (_, i) => ['100.00', '0.01', 'small' + i]);
    bids.push(['99.50', '5', 'whale']);
    f.indexOrders({ bids, asks: [['100.01', '0.02', 'ask1']] });
    expect(f.largeOrder).toBeLessThanOrEqual(5);
    f.onMakerMatch('small3', 1, 100, 0.01); // small order: no event
    f.onMakerMatch('whale', 2, 99.5, 2);
    f.onMakerMatch('whale', 3, 99.5, 3);
    f.onMakerMatch('unknown', 4, 99.5, 1);
    expect(fills.length).toBe(2);
    expect(fills[1].certainty).toBe('observed');
    expect(fills[1].detail).toMatch(/100% consumed \(fully filled\)/);
    expect(f.makerStats).toEqual({ matched: 3, unmatched: 1 });
  });
  it('summarises a level-3 book per price level', () => {
    const m = mboFromL3({ bids: [['100.00', '1', 'a'], ['100.00', '3', 'b'], ['99.99', '0.5', 'c']], asks: [['100.01', '2', 'd']] }, 0.01);
    expect(m.orders).toBe(4);
    expect(m.levels.get(10000)).toEqual({ side: 1, count: 2, max: 3, total: 4 });
  });
});

describe('Multibook aggregation', () => {
  it('sums venue books into coarse buckets (bids floored, asks ceiled) and tracks updates', async () => {
    const a = new MarketSession(I('BINANCEF:BTCUSDT', 0.1), 'live');
    const b = new MarketSession(I('OKX:BTC-USDT-SWAP', 0.1), 'live');
    const c = new MarketSession(I('BYBIT:BTCUSDT', 0.5), 'live');
    a.ingestSnapshot({ ts: 1, bids: [[100.3, 1], [100.0, 2]], asks: [[100.6, 1]] });
    b.ingestSnapshot({ ts: 1, bids: [[100.4, 3]], asks: [[100.6, 2], [101.2, 1]] });
    c.ingestSnapshot({ ts: 1, bids: [[100.0, 5]], asks: [[101.0, 4]] });
    const map: Record<string, MarketSession> = { [a.id]: a, [b.id]: b, [c.id]: c };
    const { out, h } = capture();
    const inst = { ...I('AGG:BTC', 0.5), symbol: 'BTC' };
    const f = new AggregateFeed(inst, h, async (id) => map[id], () => {});
    await f.start();
    (f as any).flush();
    const snap = out.snaps[0];
    const bids = new Map(snap.bids.map(([p, q]) => [p, q]));
    const asks = new Map(snap.asks.map(([p, q]) => [p, q]));
    // bids: 100.3,100.4 → floor bucket 100.0 ; plus 100.0 (2) and Bybit 100.0 (5) → 1+3+2+5 = 11
    expect(bids.get(100)).toBe(11);
    // asks: 100.6 → ceil 101.0 (1+2); 101.0 (4); 101.2 → 101.5 (1)
    expect(asks.get(101)).toBe(7);
    expect(asks.get(101.5)).toBe(1);
    // a venue update flows through as an absolute bucket total
    b.ingestDiff({ ts: 2, bids: [[100.4, 0]], asks: [] });
    (f as any).flush();
    expect(out.diffs[0].bids).toEqual([[100, 8]]);
    // venue trades are tagged and time-clamped monotonic
    a.ingestTrade({ ts: 50, price: 100.5, size: 1, side: 'buy' });
    b.ingestTrade({ ts: 40, price: 100.5, size: 1, side: 'sell' });
    expect(out.trades.map((t) => [t.venue, t.ts])).toEqual([
      ['BINANCEF', 50],
      ['OKX', 50],
    ]);
    expect(f.maxClampMs).toBe(10);
    f.stop();
  });

  it('spot composite converts USDT legs to USD with the quoted rate and re-buckets on a rate change', async () => {
    const bn = new MarketSession({ ...I('BINANCE:BTCUSDT', 0.01), type: 'spot' }, 'live');
    const cb = new MarketSession({ ...I('COINBASE:BTC-USD', 0.01), quote: 'USD', type: 'spot' }, 'live');
    bn.ingestSnapshot({ ts: 1, bids: [[100.0, 1]], asks: [[100.1, 1]] });
    cb.ingestSnapshot({ ts: 1, bids: [[99.9, 2]], asks: [[100.0, 3]] });
    const map: Record<string, MarketSession> = { [bn.id]: bn, [cb.id]: cb };
    const { out, h } = capture();
    const f = new AggregateFeed({ ...I('AGGS:BTC', 0.01), symbol: 'BTC', quote: 'USD' }, h, async (id) => map[id], () => {});
    f.setFx(0.999); // skip the network poll
    await f.start();
    (f as any).flush();
    const bids = new Map(out.snaps[0].bids.map(([p, q]) => [p, q]));
    const asks = new Map(out.snaps[0].asks.map(([p, q]) => [p, q]));
    // 100.00 USDT × 0.999 = 99.90 USD → same bucket as Coinbase 99.90
    expect(bids.get(99.9)).toBe(3);
    // 100.10 × 0.999 = 99.9999 → ask ceiled to 100.00 → joins Coinbase 100.00
    expect(asks.get(100)).toBe(4);
    // trades on the USDT leg are converted and rounded to the composite tick
    bn.ingestTrade({ ts: 5, price: 100.0, size: 1, side: 'buy' });
    cb.ingestTrade({ ts: 6, price: 99.95, size: 1, side: 'sell' });
    expect(out.trades.map((t) => [t.venue, t.price])).toEqual([
      ['BINANCE', 99.9],
      ['COINBASE', 99.95],
    ]);
    // rate moves to 1.0 → the Binance leg moves to 100.00 bid / 100.10 ask
    f.setFx(1);
    (f as any).flush();
    const d = out.diffs[out.diffs.length - 1];
    expect(new Map(d.bids.map(([p, q]) => [p, q])).get(99.9)).toBe(2);
    expect(new Map(d.bids.map(([p, q]) => [p, q])).get(100)).toBe(1);
    expect(new Map(d.asks.map(([p, q]) => [p, q])).get(100)).toBe(3);
    expect(new Map(d.asks.map(([p, q]) => [p, q])).get(100.1)).toBe(1);
    f.stop();
  });
});
