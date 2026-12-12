import { describe, expect, it } from 'vitest';
import { BitfinexFeed, crc32, HyperliquidFeed, krakenChecksum, SnapDiffer, sigTick } from '../src/data/venues2';
import { bps, compositePrice, corrAt, LeadLag, PremiumHistory, VenueFlow, weightedMedian } from '../src/engines/venueLens';
import { fixAt, toUsdFactor } from '../src/data/fx';
import { premiumSeries } from '../src/data/premiums';
import { parseBitfinexLiq, parseOkxLiq } from '../src/data/liquidations';
import { dailyCorr, parseTreasuryCsv, rowDaysBefore, yahooDaily } from '../src/data/context';
import { aggComponents, baseOf, klineSymbol, spotAggComponents, VENUES } from '../src/data/instruments';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { proxyTarget } = require('../electron/dataProxy.cjs');

describe('venue connectors (session 24)', () => {
  it('turns repeated full books into one snapshot and then diffs', () => {
    const d = new SnapDiffer();
    const a = d.push([[100, 1], [99, 2]], [[101, 1]]);
    expect(a.snapshot).toBe(true);
    expect(a.bids).toEqual([[100, 1], [99, 2]]);
    const b = d.push([[100, 1.5], [98, 1]], [[101, 1]]);
    expect(b.snapshot).toBe(false);
    expect(b.bids).toContainEqual([100, 1.5]);
    expect(b.bids).toContainEqual([98, 1]);
    expect(b.bids).toContainEqual([99, 0]); // gone from the push → removed
    expect(b.asks).toEqual([]); // unchanged → nothing sent
    // order counts are part of a level
    const c = d.push([[100, 1.5, 3], [98, 1]], [[101, 1]]);
    expect(c.bids).toEqual([[100, 1.5, 3]]);
  });

  it('computes CRC32 and the Kraken book checksum the documented way', () => {
    expect(crc32('123456789')).toBe(0xcbf43926);
    const bids = new Map([[45283.5, 0.1], [45283.4, 1.2]]);
    const asks = new Map([[45285.2, 0.0015]]);
    // asks first (lowest first): "452852" + "150000" ; then bids (highest first)
    const s = '452852' + '150000' + '452835' + '10000000' + '452834' + '120000000';
    expect(krakenChecksum(bids, asks, 1, 8)).toBe(crc32(s));
  });

  it('reads Bitfinex book rows and merges the two Hyperliquid books', () => {
    expect(BitfinexFeed.level([47000, 2, 0.5])).toEqual({ side: 1, lv: [47000, 0.5, 2] });
    expect(BitfinexFeed.level([47010, 1, -0.3])).toEqual({ side: -1, lv: [47010, 0.3, 1] });
    expect(BitfinexFeed.level([47010, 0, -1])).toEqual({ side: -1, lv: [47010, 0] });
    const top: any = [[[100, 1, 1], [99, 1, 1]], [[101, 1, 1], [102, 1, 1]]];
    const deep: any = [[[100, 5, 1], [99, 5, 1], [98, 5, 1], [97, 5, 1]], [[101, 5, 1], [102, 5, 1], [103, 5, 1]]];
    const [b, a] = HyperliquidFeed.compose(top, deep);
    expect(b.map((x) => x[0])).toEqual([100, 99, 98, 97]);
    expect(b[0][1]).toBe(1); // inner levels from the fast push
    expect(a.map((x) => x[0])).toEqual([101, 102, 103]);
    expect(HyperliquidFeed.compose([[], []], deep)).toBe(deep);
  });

  it('derives price steps from significant digits', () => {
    expect(sigTick(47462, 5)).toBe(1);
    expect(sigTick(1458.4, 5)).toBeCloseTo(0.1);
    expect(sigTick(0.161, 5)).toBeCloseTo(0.00001);
  });

  it('lists the new venues and maps them for candles and composites', () => {
    for (const v of ['KRAKEN', 'BITSTAMP', 'BITFINEX', 'UPBIT', 'HYPER', 'BITGET']) expect(VENUES).toContain(v);
    expect(baseOf('KRAKEN:BTCUSD')).toBe('BTC');
    expect(baseOf('UPBIT:KRW-ETH')).toBe('ETH');
    expect(baseOf('HYPER:SOL')).toBe('SOL');
    expect(baseOf('BITGET:XRPUSDT')).toBe('XRP');
    expect(klineSymbol('KRAKEN:BTCUSD')).toEqual({ id: 'BINANCE:BTCUSDT', substituted: true });
    expect(klineSymbol('HYPER:ETH')).toEqual({ id: 'BINANCEF:ETHUSDT', substituted: true });
    expect(spotAggComponents('BTC')).toEqual(['BINANCE:BTCUSDT', 'COINBASE:BTC-USD', 'KRAKEN:BTCUSD', 'BITSTAMP:BTCUSD', 'BITFINEX:BTCUSD']);
    expect(aggComponents('BTC')).toContain('BITGET:BTCUSDT');
    expect(aggComponents('BTC')).not.toContain('HYPER:BTC'); // USDC-margined: would cross the USDT book
  });
});

describe('local data relay', () => {
  it('reaches only allow-listed bases, GET paths without traversal', () => {
    expect(proxyTarget('/proxy/data/yahoo/%5EGSPC', '?range=6mo&interval=1d')).toBe('https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=6mo&interval=1d');
    expect(proxyTarget('/proxy/data/bitfinex/trades/tBTCUSD/hist', '?limit=10')).toBe('https://api-pub.bitfinex.com/v2/trades/tBTCUSD/hist?limit=10');
    expect(proxyTarget('/proxy/data/evil/x', '')).toBeNull();
    expect(proxyTarget('/proxy/data/yahoo/../../x', '')).toBeNull();
    expect(proxyTarget('/proxy/data/yahoo//evil.com/x', '')).toBeNull();
    expect(proxyTarget('/proxy/data/yahoo/@evil.com', '')).toBeNull();
    expect(proxyTarget('/proxy/data/yahoo/x', '?a=<script>')).toBeNull();
  });
});

describe('venue lens engine', () => {
  it('builds the composite from spot venues, weighted by traded notional', () => {
    expect(weightedMedian([{ v: 1, w: 1 }, { v: 2, w: 1 }, { v: 10, w: 5 }])).toBe(10);
    const rows = [
      { venue: 'A', type: 'spot' as const, usdMid: 100, weight: 10 },
      { venue: 'B', type: 'spot' as const, usdMid: 100.1, weight: 1 },
      { venue: 'P', type: 'perp' as const, usdMid: 99, weight: 1000 },
      { venue: 'K', type: 'spot' as const, regional: true, usdMid: 102, weight: 1000 },
    ];
    expect(compositePrice(rows)).toBe(100); // perpetual and regional volume do not move it
    expect(compositePrice(rows.filter((r) => r.type === 'perp'))).toBe(99); // no spot: every venue counts
    expect(bps(100.1, 100)).toBeCloseTo(10);
  });

  it('keeps taker flow in one-second buckets and a cumulative delta', () => {
    const f = new VenueFlow(60);
    const t0 = 1_000_000_000_000;
    f.add('A', t0, 100, 'buy');
    f.add('A', t0 + 500, 50, 'sell');
    f.add('A', t0 + 10_000, 30, 'buy');
    f.add('B', t0 + 10_000, 20, 'sell');
    expect(f.sums('A', t0 + 10_000, 60)).toEqual({ buy: 130, sell: 50 });
    expect(f.sums('A', t0 + 10_000, 5)).toEqual({ buy: 30, sell: 0 });
    const c = f.cvd(['A', 'B'], t0 + 10_000, 20, 1);
    expect(c[c.length - 1].v).toBe(130 - 50 - 20);
    // after the window rolls over, old seconds are gone
    f.add('A', t0 + 100_000, 1, 'buy');
    expect(f.sums('A', t0 + 100_000, 60)).toEqual({ buy: 1, sell: 0 });
  });

  it('finds the venue that moves first', () => {
    const ll = new LeadLag(200, 1500);
    // A random walk: venue L leads by 3 steps, F and G follow
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
    const path: number[] = [100];
    for (let i = 1; i < 1300; i++) path.push(path[i - 1] * (1 + rnd() * 0.0004));
    for (let i = 3; i < 1300; i++) ll.push(new Map([['L', path[i]], ['F', path[i - 3]], ['G', path[i - 3]]]));
    const l = ll.lead('L');
    expect(l.lagMs).toBe(600);
    expect(l.corr).toBeGreaterThan(0.9);
    // F moves with G at the same time and after L: never ahead
    expect(ll.lead('F').lagMs).toBeLessThanOrEqual(0);
    // a venue that never moves has no answer rather than a made-up one
    const q = new LeadLag(200, 300);
    for (let i = 0; i < 300; i++) q.push(new Map([['A', 100], ['B', 100 + i]]));
    expect(q.lead('A').lagMs).toBeNaN();
  });

  it('correlates only the overlapping finite pairs', () => {
    expect(corrAt([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0)).toBeCloseTo(1);
    expect(corrAt([1, 2], [1, 2], 0)).toBeNaN();
  });

  it('records premiums once a second with gaps for venues that arrive later', () => {
    const h = new PremiumHistory(3);
    h.push(1000, new Map([['A', 1]]));
    h.push(1500, new Map([['A', 2]])); // < 1 s later: skipped
    h.push(2000, new Map([['A', 3], ['B', 5]]));
    expect(h.series.get('A')).toEqual([1, 3]);
    expect(h.series.get('B')).toEqual([NaN, 5]);
    h.push(3000, new Map([['A', 4]]));
    h.push(4000, new Map([['A', 5]]));
    expect(h.t).toEqual([2000, 3000, 4000]);
  });
});

describe('rates and premiums', () => {
  it('converts quotes to USD with the rate it was given', () => {
    expect(toUsdFactor('USD', { usdt: 0.999, krw: 1300 })).toBe(1);
    expect(toUsdFactor('USDT', { usdt: 0.999, krw: 1300 })).toBe(0.999);
    expect(toUsdFactor('KRW', { usdt: 0.999, krw: 1300 })).toBeCloseTo(1 / 1300);
    expect(toUsdFactor('KRW', { usdt: 0.999, krw: NaN })).toBeNaN();
    expect(toUsdFactor('EUR', { usdt: 0.999, krw: 1300 })).toBeNaN();
  });

  it('carries the last daily fix over weekends', () => {
    const fx: [number, number][] = [
      [Date.parse('2026-12-04'), 1319.85],
      [Date.parse('2026-12-07'), 1312.32],
    ];
    expect(fixAt(fx, Date.parse('2026-12-06T12:00:00Z'))).toBe(1319.85);
    expect(fixAt(fx, Date.parse('2026-12-07T01:00:00Z'))).toBe(1312.32);
    expect(fixAt(fx, Date.parse('2026-12-01'))).toBeNaN();
  });

  it('builds a premium series only where every leg has a value', () => {
    const num = new Map([[1, 101], [2, 102], [3, 103]]);
    const den = (t: number) => (t === 2 ? NaN : 100);
    expect(premiumSeries(num, den)).toEqual([{ t: 1, v: 101 / 100 - 1 }, { t: 3, v: 103 / 100 - 1 }]);
  });
});

describe('market-wide liquidations', () => {
  it('reads OKX liquidations with contract values', () => {
    const m = { data: [{ instId: 'BTC-USDT-SWAP', details: [{ side: 'sell', sz: '14.95', bkPx: '47362', ts: '1797063322512' }] }, { instId: 'XYZ-USDT-SWAP', details: [{ side: 'buy', sz: '1', bkPx: '1', ts: '1' }] }] };
    const out = parseOkxLiq(m, (id) => (id === 'BTC-USDT-SWAP' ? 0.01 : NaN));
    expect(out).toHaveLength(1); // unknown contract value: skipped, not guessed
    expect(out[0]).toMatchObject({ venue: 'OKX', symbol: 'BTCUSDT', side: 'sell', price: 47362 });
    expect(out[0].size).toBeCloseTo(0.1495);
  });

  it('reads Bitfinex liquidations once per position', () => {
    const closed = ['pos', 195973096, 1797050968524, null, 'tAVAXF0:USTF0', -20, 5.689925, null, 1, 1, null, 5.9295];
    expect(parseBitfinexLiq(closed)).toMatchObject({ venue: 'Bitfinex', base: 'AVAX', symbol: 'AVAXUSDT', side: 'buy', price: 5.9295, size: 20 });
    expect(parseBitfinexLiq([...closed.slice(0, 8), 0, 0, null, 5.9])).toBeNull();
    expect(parseBitfinexLiq(['funding'])).toBeNull();
  });
});

describe('market context', () => {
  it('reads Yahoo daily closes by exchange date and correlates them with BTC', () => {
    const day = 86_400;
    const t0 = Date.parse('2026-11-02T14:30:00Z') / 1000;
    const closes = [100, 101, 99, 102, 103, 101, 104, 105, 103, 106, 108, 107];
    const j = { chart: { result: [{ meta: { gmtoffset: -18000 }, timestamp: closes.map((_, i) => t0 + i * day), indicators: { quote: [{ close: closes.map((c, i) => (i === 5 ? null : c)) }] } }] } };
    const d = yahooDaily(j);
    expect(d).toHaveLength(11); // the null close is left out
    expect(d[0].day).toBe('2026-11-02');
    const btc = new Map(d.map((x) => [x.day, x.v * 470]));
    expect(dailyCorr(d, btc, 30)).toBeCloseTo(1);
    const inv = new Map(d.map((x) => [x.day, 1e6 / x.v]));
    expect(dailyCorr(d, inv, 30)).toBeCloseTo(-1, 1);
  });

  it('parses the Treasury yield curve CSV and finds the month-ago curve', () => {
    const csv = 'Date,"1 Mo","2 Mo","10 Yr","2 Yr"\n12/11/2026,4.29,4.38,4.41,4.12\n11/10/2026,4.31,4.36,4.30,4.05\n12/10/2026,4.28,4.37,4.40,4.11\n';
    const rows = parseTreasuryCsv(csv);
    expect(rows.map((r) => r.date)).toEqual(['2026-11-10', '2026-12-10', '2026-12-11']);
    expect(rows[2].y['10 Yr']).toBe(4.41);
    expect(rowDaysBefore(rows, 30)?.date).toBe('2026-11-10');
    expect(rowDaysBefore(rows, 1)?.date).toBe('2026-12-10');
  });
});
