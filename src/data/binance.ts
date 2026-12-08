/**
 * Binance connector — spot (BINANCE:) and USD-M perpetual futures (BINANCEF:).
 * Public, unauthenticated endpoints only. CORS verified 2026-11-28.
 */
import { after } from '../core/clock';
import type { Candle, DepthDiff, DepthSnapshot, Instrument, Trade } from '../core/types';
import { DepthSync } from '../engines/orderbook';
import { provenance } from './provenance';
import { getJSON, RateLimiter, ReconnectingWS, sleep } from './ws';
import { registerFeed, type FeedHandlers, type MarketFeed } from './feeds';

export type Venue = 'spot' | 'perp';

const REST = { spot: ['https://api.binance.com', 'https://data-api.binance.vision'], perp: ['https://fapi.binance.com'] };
const WSS = { spot: ['wss://stream.binance.com:9443/stream', 'wss://data-stream.binance.vision/stream'], perp: ['wss://fstream.binance.com/public/stream'] };
/**
 * Binance USD-M futures split its WebSocket routes (verified 2026-11-29):
 *   /public  → order book (depth) streams
 *   /market  → aggTrade, kline, markPrice, forceOrder
 * The legacy root route no longer delivers aggTrade/kline.
 */
export const PERP_MARKET_WS = 'wss://fstream.binance.com/market';
const PATH = { spot: '/api/v3', perp: '/fapi/v1' };

const limiter = { spot: new RateLimiter(3000), perp: new RateLimiter(1200) };

async function rest<T = any>(v: Venue, path: string, weight = 1, background = false): Promise<T> {
  await limiter[v].take(weight, background);
  let err: any;
  for (const base of REST[v]) {
    try {
      return await getJSON<T>(base + path, { retries: 1 });
    } catch (e) {
      err = e;
    }
  }
  throw err;
}

export function instrumentId(v: Venue, symbol: string) {
  return `${v === 'spot' ? 'BINANCE' : 'BINANCEF'}:${symbol}`;
}

export function parseId(id: string): { v: Venue; symbol: string } {
  const [ex, sym] = id.split(':');
  return { v: ex === 'BINANCEF' ? 'perp' : 'spot', symbol: sym };
}

let fundP: Promise<Map<string, number>> | null = null;
/**
 * Hours between funding settlements per USD-M symbol. Binance lists the symbols whose interval or
 * caps were changed; the rest settle every 8 h. Most listed symbols are NOT 8 h. Rejects if unavailable.
 */
export function fundingIntervals(): Promise<Map<string, number>> {
  fundP ??= rest<any[]>('perp', '/fapi/v1/fundingInfo', 1)
    .then((j) => new Map(j.map((x) => [x.symbol as string, +x.fundingIntervalHours])))
    .catch((e) => {
      fundP = null;
      throw e;
    });
  return fundP;
}

let instCache: Record<Venue, Instrument[] | null> = { spot: null, perp: null };

/** instruments already downloaded, or null */
export const knownInstruments = (v: Venue) => instCache[v];

export async function loadInstruments(v: Venue): Promise<Instrument[]> {
  if (instCache[v]) return instCache[v]!;
  const [j, fund] = await Promise.all([rest<any>(v, PATH[v] + '/exchangeInfo', 20), v === 'perp' ? fundingIntervals().catch(() => null) : null]);
  const out: Instrument[] = [];
  for (const s of j.symbols ?? []) {
    if (s.status !== 'TRADING') continue;
    if (v === 'perp' && s.contractType !== 'PERPETUAL') continue;
    const pf = s.filters.find((f: any) => f.filterType === 'PRICE_FILTER');
    const lf = s.filters.find((f: any) => f.filterType === 'LOT_SIZE');
    out.push({ id: instrumentId(v, s.symbol), exchange: v === 'spot' ? 'Binance' : 'Binance USD-M', symbol: s.symbol, base: s.baseAsset, quote: s.quoteAsset, type: v === 'spot' ? 'spot' : 'perp', tickSize: +pf.tickSize, lotSize: +lf.stepSize, multiplier: 1, fundingIntervalH: fund ? (fund.get(s.symbol) ?? 8) : undefined });
  }
  instCache[v] = out;
  return out;
}

export async function getInstrument(id: string): Promise<Instrument> {
  const { v, symbol } = parseId(id);
  const list = await loadInstruments(v);
  const i = list.find((x) => x.symbol === symbol);
  if (!i) throw new Error(`unknown instrument ${id}`);
  return i;
}

export const INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w'] as const;
export type Interval = (typeof INTERVALS)[number];
export const INTERVAL_MS: Record<string, number> = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3, '1d': 86400e3, '1w': 604800e3 };

/** klines include taker-buy base volume → historical bar delta is exchange data, not inferred */
export async function klines(id: string, interval: string, limit = 1000, endTime?: number): Promise<Candle[]> {
  const { v, symbol } = parseId(id);
  const q = `${PATH[v]}/klines?symbol=${symbol}&interval=${interval}&limit=${Math.min(limit, v === 'spot' ? 1000 : 1500)}${endTime ? `&endTime=${endTime}` : ''}`;
  const j = await rest<any[]>(v, q, v === 'spot' ? 2 : limit > 1000 ? 10 : limit >= 500 ? 5 : limit >= 100 ? 2 : 1);
  return j.map((k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], tc: k[6], trades: k[8], vb: +k[9] }));
}

/** paginate backwards to get `count` candles */
export async function klinesHistory(id: string, interval: string, count: number): Promise<Candle[]> {
  let out: Candle[] = [];
  let end: number | undefined;
  while (out.length < count) {
    const batch = await klines(id, interval, 1000, end);
    if (!batch.length) break;
    out = [...batch, ...out];
    end = batch[0].t - 1;
    if (batch.length < 1000) break;
  }
  const seen = new Set<number>();
  return out.filter((c) => (seen.has(c.t) ? false : (seen.add(c.t), true))).slice(-count);
}

export async function depthSnapshot(id: string, limit = 1000): Promise<DepthSnapshot> {
  const { v, symbol } = parseId(id);
  const j = await rest<any>(v, `${PATH[v]}/depth?symbol=${symbol}&limit=${limit}`, v === 'spot' ? (limit > 1000 ? 250 : 50) : 20);
  return { ts: j.T ?? Date.now(), seq: j.lastUpdateId, bids: j.bids.map((x: string[]) => [+x[0], +x[1]]), asks: j.asks.map((x: string[]) => [+x[0], +x[1]]) };
}

/**
 * Backfill aggregated trades walking backwards by aggregate id from `beforeId`
 * until `sinceTs` is covered or `maxRequests` is reached. Returns ascending. If a request fails
 * (e.g. rate limit) the trades fetched so far are returned: they join up with the live ones.
 */
export async function backfillTrades(id: string, beforeId: number, sinceTs: number, maxRequests = 120, onProgress?: (n: number, oldest: number) => void, signal?: AbortSignal): Promise<(Trade & { id: number })[]> {
  const { v, symbol } = parseId(id);
  const chunks: (Trade & { id: number })[][] = [];
  let from = beforeId - 1000;
  let total = 0;
  for (let r = 0; r < maxRequests && from > 0; r++) {
    if (signal?.aborted) break;
    let j: any[];
    try {
      j = await rest<any[]>(v, `${PATH[v]}/aggTrades?symbol=${symbol}&fromId=${Math.max(0, from)}&limit=1000`, v === 'spot' ? 4 : 20, true);
    } catch (e) {
      if (!chunks.length) throw e;
      console.warn('[binance] trade history cut short', e);
      break;
    }
    const batch = j.filter((t) => t.a < beforeId).map((t) => ({ id: t.a as number, ts: t.T as number, price: +t.p, size: +t.q, side: (t.m ? 'sell' : 'buy') as Trade['side'] }));
    if (!batch.length) break;
    chunks.unshift(batch);
    total += batch.length;
    beforeId = batch[0].id;
    onProgress?.(total, batch[0].ts);
    if (batch[0].ts <= sinceTs) break;
    from = beforeId - 1000;
  }
  const all = chunks.flat();
  return all.filter((t) => t.ts >= sinceTs);
}

export async function ticker24h(v: Venue): Promise<any[]> {
  return rest<any[]>(v, `${PATH[v]}/ticker/24hr`, v === 'spot' ? 80 : 40);
}

// ─────────────────────────── futures analytics ───────────────────────────

export async function premiumIndex(symbol?: string) {
  return rest<any>('perp', `/fapi/v1/premiumIndex${symbol ? `?symbol=${symbol}` : ''}`, symbol ? 1 : 10);
}
export async function fundingHistory(symbol: string, limit = 1000, startTime?: number) {
  const j = await rest<any[]>('perp', `/fapi/v1/fundingRate?symbol=${symbol}&limit=${limit}${startTime ? `&startTime=${startTime}` : ''}`, 1);
  return j.map((x) => ({ t: x.fundingTime as number, rate: +x.fundingRate, mark: +(x.markPrice ?? NaN) }));
}
export async function openInterest(symbol: string) {
  const j = await rest<any>('perp', `/fapi/v1/openInterest?symbol=${symbol}`, 1);
  return { oi: +j.openInterest, t: j.time };
}
const FD = (p: string) => getJSON<any[]>('https://fapi.binance.com/futures/data/' + p);
export async function openInterestHist(symbol: string, period = '5m', limit = 288) {
  const j = await FD(`openInterestHist?symbol=${symbol}&period=${period}&limit=${limit}`);
  return j.map((x) => ({ t: x.timestamp, oi: +x.sumOpenInterest, oiUsd: +x.sumOpenInterestValue }));
}
export async function longShortRatio(symbol: string, kind: 'global' | 'topAccount' | 'topPosition', period = '5m', limit = 288) {
  const path = kind === 'global' ? 'globalLongShortAccountRatio' : kind === 'topAccount' ? 'topLongShortAccountRatio' : 'topLongShortPositionRatio';
  const j = await FD(`${path}?symbol=${symbol}&period=${period}&limit=${limit}`);
  return j.map((x) => ({ t: x.timestamp, ratio: +x.longShortRatio, long: +x.longAccount, short: +x.shortAccount }));
}
export async function takerRatio(symbol: string, period = '5m', limit = 288) {
  const j = await FD(`takerlongshortRatio?symbol=${symbol}&period=${period}&limit=${limit}`);
  return j.map((x) => ({ t: x.timestamp, ratio: +x.buySellRatio, buy: +x.buyVol, sell: +x.sellVol }));
}
export async function basisHist(pair: string, period = '1h', limit = 200) {
  const j = await FD(`basis?pair=${pair}&contractType=PERPETUAL&period=${period}&limit=${limit}`);
  return j.map((x) => ({ t: x.timestamp, basis: +x.basis, rate: +x.basisRate, index: +x.indexPrice, futures: +x.futuresPrice }));
}

// ───────────────────────────────── live feed ─────────────────────────────────

export class BinanceFeed implements MarketFeed {
  private ws: ReconnectingWS | null = null;
  /** perps only: separate socket for market streams (trades, mark, liquidations) */
  private ws2: ReconnectingWS | null = null;
  private sync: DepthSync;
  private v: Venue;
  private symbol: string;
  private resyncing = false;
  private stopped = false;
  /** local clock − exchange clock incl. network delay, smallest seen recently (spot quotes carry no time) */
  private lag = Infinity;
  private quote = { bid: 0, ask: 0, at: 0 };
  readonly keys: { trades: string; depth: string; mark: string; liq: string };

  constructor(public id: string, private h: FeedHandlers) {
    const p = parseId(id);
    this.v = p.v;
    this.symbol = p.symbol;
    this.sync = new DepthSync(this.v === 'spot' ? 'spot' : 'futures');
    this.keys = { trades: `${id}:trades`, depth: `${id}:depth`, mark: `${id}:mark`, liq: `${id}:liq` };
    const ex = this.v === 'spot' ? 'Binance Spot' : 'Binance USD-M';
    provenance.register({ key: this.keys.trades, source: 'WebSocket aggTrade', exchange: ex, instrument: this.symbol, dataType: 'Trades (aggregated per taker order & price)', kind: 'live', tsPrecision: 'ms', updateFrequency: 'real-time push', coverage: 'from connect (+ REST backfill, marked historical)', limitations: ['aggTrade merges fills of one taker order at one price', 'aggressor side is exchange-reported (m flag)'] });
    provenance.register({ key: this.keys.depth, source: `WebSocket depth@100ms + REST snapshot`, exchange: ex, instrument: this.symbol, dataType: 'L2 order book (market-by-price)', kind: 'live', tsPrecision: 'ms', updateFrequency: '100 ms diffs', coverage: 'live only — NO historical order book (recorded locally from connect)', limitations: ['MBP only: no order ids / queue positions', 'levels far from mid may be stale after drifting out of snapshot range'] });
    if (this.v === 'perp') {
      provenance.register({ key: this.keys.mark, source: 'WebSocket markPrice@1s', exchange: ex, instrument: this.symbol, dataType: 'Mark / index / funding', kind: 'live', tsPrecision: 'ms', updateFrequency: '1 s', coverage: 'live', limitations: [] });
      provenance.register({ key: this.keys.liq, source: 'WebSocket forceOrder', exchange: ex, instrument: this.symbol, dataType: 'Liquidation orders', kind: 'live', tsPrecision: 'ms', updateFrequency: 'push, max 1 per 1000 ms per symbol', coverage: 'live only', limitations: ['SAMPLED: Binance pushes only the latest liquidation per symbol per second — totals are a lower bound'] });
    }
  }

  start() {
    this.stopped = false;
    const s = this.symbol.toLowerCase();
    const depthStreams = [`${s}@depth@100ms`, `${s}@bookTicker`];
    const marketStreams = this.v === 'perp' ? [`${s}@aggTrade`, `${s}@markPrice@1s`, `${s}@forceOrder`] : [`${s}@aggTrade`];
    const onStatus = (st: string) => {
      if (this.stopped) return; // a deliberately stopped feed is idle, not down
      this.h.onStatus?.(st);
      if (st !== 'open') {
        provenance.status(this.keys.trades, st === 'connecting' ? 'connecting' : 'down');
        provenance.status(this.keys.depth, st === 'connecting' ? 'connecting' : 'down');
      }
    };
    // spot: one combined socket; perps: depth on /public, market data on /market
    const first = this.v === 'spot' ? [...marketStreams, ...depthStreams] : depthStreams;
    this.ws = new ReconnectingWS({
      name: this.id,
      urls: WSS[this.v].map((u) => `${u}?streams=${first.join('/')}`),
      staleMs: 20_000,
      onOpen: () => {
        this.sync.reset();
        provenance.status(this.keys.depth, 'resyncing');
        // let diffs buffer briefly, then snapshot
        after(() => this.resync(), 600);
      },
      onStatus,
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
    if (this.v === 'perp') {
      this.ws2 = new ReconnectingWS({
        name: this.id + ':market',
        urls: [`${PERP_MARKET_WS}/stream?streams=${marketStreams.join('/')}`],
        staleMs: 30_000,
        onStatus: (st) => !this.stopped && st !== 'open' && provenance.status(this.keys.trades, st === 'connecting' ? 'connecting' : 'down'),
        onMessage: (m, recv) => this.onMessage(m, recv),
      });
      this.ws2.connect();
    }
  }

  backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, oldest: number) => void) {
    return backfillTrades(this.id, Number(first.id), since, 150, onProgress);
  }

  get socket() {
    return this.ws;
  }

  private async resync() {
    if (this.resyncing || this.stopped) return;
    this.resyncing = true;
    provenance.status(this.keys.depth, 'resyncing');
    try {
      for (let a = 0; a < 5 && !this.stopped; a++) {
        const snap = await depthSnapshot(this.id, 1000);
        const r = this.sync.onSnapshot(snap.seq!);
        if (r.ok) {
          this.h.onSnapshot(snap);
          for (const d of r.apply) this.h.onDiff(d);
          provenance.status(this.keys.depth, 'ok');
          break;
        }
        await sleep(500 + a * 500);
      }
    } catch (e) {
      console.warn('[binance] snapshot failed', e);
      provenance.status(this.keys.depth, 'degraded');
      after(() => {
        this.resyncing = false;
        this.resync();
      }, 3000);
      return;
    }
    this.resyncing = false;
  }

  private onMessage(m: any, recv: number) {
    const d = m.data;
    if (!d) return;
    if (d.u !== undefined && typeof d.b === 'string' && typeof d.a === 'string') {
      // bookTicker: hundreds a second, nearly all of them only a size
      const bid = +d.b,
        ask = +d.a;
      const ts = d.T ?? (isFinite(this.lag) ? recv - this.lag : 0);
      if (ts && (bid !== this.quote.bid || ask !== this.quote.ask || ts - this.quote.at > 1000)) {
        this.quote = { bid, ask, at: ts };
        this.h.onQuote?.({ ts, bid, ask });
      }
      return;
    }
    if (d.E) this.lag = recv - d.E < this.lag ? recv - d.E : this.lag + Math.min(1, (recv - d.E - this.lag) * 0.002);
    switch (d.e) {
      case 'aggTrade':
        provenance.tick(this.keys.trades, recv);
        this.h.onTrade({ id: d.a, ts: d.T, price: +d.p, size: +d.q, side: d.m ? 'sell' : 'buy' });
        break;
      case 'depthUpdate': {
        provenance.tick(this.keys.depth, recv);
        const diff: DepthDiff = { ts: d.E, firstSeq: d.U, lastSeq: d.u, prevSeq: d.pu, bids: d.b.map((x: string[]) => [+x[0], +x[1]]), asks: d.a.map((x: string[]) => [+x[0], +x[1]]) };
        const r = this.sync.onDiff(diff);
        if (r === 'apply') this.h.onDiff(diff);
        else if (r === 'gap') {
          provenance.gap(this.keys.depth);
          this.resync();
        }
        break;
      }
      case 'markPriceUpdate':
        provenance.tick(this.keys.mark, recv);
        this.h.onMark?.({ ts: d.E, mark: +d.p, index: +d.i, funding: +d.r, nextFunding: d.T });
        break;
      case 'forceOrder': {
        provenance.tick(this.keys.liq, recv);
        this.h.onLiquidation?.(parseForceOrder(d.o));
        break;
      }
    }
  }

  stop() {
    this.stopped = true;
    this.ws?.close();
    this.ws2?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

export interface Liquidation {
  ts: number;
  symbol: string;
  /** side of the liquidation ORDER: sell = a long was liquidated */
  side: 'buy' | 'sell';
  price: number;
  size: number;
}

/** Binance forceOrder payload → liquidation (average fill price and filled size once known) */
export function parseForceOrder(o: any): Liquidation {
  return { ts: o.T, symbol: o.s, side: o.S === 'SELL' ? 'sell' : 'buy', price: +o.ap || +o.p, size: +o.z || +o.q };
}

/** market-wide liquidation stream (all symbols) */
export function allLiquidations(onLiq: (l: Liquidation) => void) {
  provenance.register({ key: 'BINANCEF:*:liq', source: 'WebSocket !forceOrder@arr', exchange: 'Binance USD-M', instrument: 'ALL', dataType: 'Liquidations (all symbols)', kind: 'live', tsPrecision: 'ms', updateFrequency: 'push, sampled 1/s/symbol', coverage: 'live only', limitations: ['SAMPLED by the exchange — a lower bound of true liquidations'] });
  const ws = new ReconnectingWS({
    urls: [`${PERP_MARKET_WS}/ws/!forceOrder@arr`],
    staleMs: 120_000,
    onMessage: (d, recv) => {
      const o = d?.o;
      if (!o) return;
      provenance.tick('BINANCEF:*:liq', recv);
      onLiq(parseForceOrder(o));
    },
  });
  ws.connect();
  return () => ws.close();
}

registerFeed('BINANCE', (inst, h) => new BinanceFeed(inst.id, h));
registerFeed('BINANCEF', (inst, h) => new BinanceFeed(inst.id, h));
