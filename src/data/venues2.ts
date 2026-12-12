/**
 * More public venues: Kraken, Bitstamp, Bitfinex (USD spot), Hyperliquid and Bitget (perpetuals), Upbit (KRW spot).
 * Formats verified live 2026-12-12:
 *  - Kraken WS v2 `book` (snapshot + updates, CRC32 checksum of the top 10, book truncated to the subscribed depth
 *    by the client), `trade` (side = taker side, trade_id +1 per pair).
 *  - Bitstamp `order_book_<pair>` (top 100 each push, no sequence), `live_trades_<pair>` (type 0 = buy taker).
 *  - Bitfinex WS v2 `book` P0 (price, count, amount: amount > 0 bid, count 0 = delete), `trades` ('te' events,
 *    amount sign = taker side), heartbeats `[chanId,"hb"]`. Its REST sends no CORS header → local data relay.
 *  - Hyperliquid `l2Book` (top 20 per side, full snapshot each push, order count per level), `trades`
 *    (side B = buy taker), `activeAssetCtx` (mark, oracle, hourly funding, open interest).
 *  - Bitget v2 `books` (500 levels, snapshot + updates chained by seq/pseq), `trade`, `ticker`.
 *  - Upbit `orderbook` (15 levels, snapshot each push) and `trade` (ab BID = buy taker), binary frames.
 */
import { every, type Cancel } from '../core/clock';
import type { Instrument, LevelUpdate, Trade } from '../core/types';
import { registerFeed, type FeedHandlers, type MarketFeed } from './feeds';
import { provenance } from './provenance';
import { getJSON, ReconnectingWS, sleep } from './ws';

type Lv = LevelUpdate;

function reg(id: string, ex: string, sym: string, o: { depth: string; trades: string; depthLimits: string[]; tradeLimits: string[]; depthFreq: string; coverage?: string }) {
  const keys = { trades: `${id}:trades`, depth: `${id}:depth` };
  provenance.register({ key: keys.trades, source: o.trades, exchange: ex, instrument: sym, dataType: 'Trades', kind: 'live', tsPrecision: 'ms', updateFrequency: 'real-time push', coverage: o.coverage ?? 'from connect (+ REST backfill)', limitations: o.tradeLimits });
  provenance.register({ key: keys.depth, source: o.depth, exchange: ex, instrument: sym, dataType: 'L2 order book', kind: 'live', tsPrecision: 'ms', updateFrequency: o.depthFreq, coverage: 'live only — no historical order book', limitations: o.depthLimits });
  return keys;
}

/** prices with a fixed number of significant digits (Bitfinex P0, Hyperliquid): the step at this price */
export function sigTick(price: number, digits = 5) {
  if (!(price > 0)) return NaN;
  return 10 ** (Math.floor(Math.log10(price)) - (digits - 1));
}

/**
 * Venues that push their whole top-N book on every change: the first push becomes a snapshot, every later
 * one a diff against the previous push (levels gone from it are sent with size 0), so the flow detectors
 * see real level changes instead of a reload.
 */
export class SnapDiffer {
  private b = new Map<number, [number, number | undefined]>();
  private a = new Map<number, [number, number | undefined]>();
  started = false;
  reset() {
    this.b.clear();
    this.a.clear();
    this.started = false;
  }
  push(bids: Lv[], asks: Lv[]): { snapshot: boolean; bids: Lv[]; asks: Lv[] } {
    const side = (prev: Map<number, [number, number | undefined]>, next: Lv[]) => {
      const out: Lv[] = [];
      const seen = new Map<number, [number, number | undefined]>();
      for (const [p, q, n] of next) {
        if (!(q > 0)) continue;
        seen.set(p, [q, n]);
        const o = prev.get(p);
        if (!o || o[0] !== q || o[1] !== n) out.push(n === undefined ? [p, q] : [p, q, n]);
      }
      for (const p of prev.keys()) if (!seen.has(p)) out.push([p, 0]);
      return { out, seen };
    };
    const B = side(this.b, bids),
      A = side(this.a, asks);
    this.b = B.seen;
    this.a = A.seen;
    if (!this.started) {
      this.started = true;
      return { snapshot: true, bids: bids.filter((x) => x[1] > 0), asks: asks.filter((x) => x[1] > 0) };
    }
    return { snapshot: false, bids: B.out, asks: A.out };
  }
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(s: string) {
  let c = 0xffffffff;
  for (let i = 0; i < s.length; i++) c = CRC_TABLE[(c ^ s.charCodeAt(i)) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Kraken v2 book checksum: top 10 asks (lowest first) then top 10 bids (highest first); each level is its price
 * and quantity printed with the pair's decimals, the dot and leading zeros removed, all concatenated; CRC32.
 */
export function krakenChecksum(bids: Map<number, number>, asks: Map<number, number>, priceDec: number, qtyDec: number) {
  const f = (x: number, d: number) => x.toFixed(d).replace('.', '').replace(/^0+/, '');
  const top = (m: Map<number, number>, asc: boolean) => [...m.keys()].sort((x, y) => (asc ? x - y : y - x)).slice(0, 10);
  let s = '';
  for (const p of top(asks, true)) s += f(p, priceDec) + f(asks.get(p)!, qtyDec);
  for (const p of top(bids, false)) s += f(p, priceDec) + f(bids.get(p)!, qtyDec);
  return crc32(s);
}

/** extra per-instrument facts the generic Instrument type has no field for */
export const venueMeta = new Map<string, { wsSymbol: string; priceDec?: number; qtyDec?: number; restPair?: string }>();

// ─────────────────────────────── KRAKEN ───────────────────────────────
const KRAKEN_DEPTH = 500;

export class KrakenFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private bids = new Map<number, number>();
  private asks = new Map<number, number>();
  private ready = false;
  private lastTid = -1;
  private stopped = false;
  private meta;
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.meta = venueMeta.get(inst.id) ?? { wsSymbol: `${inst.base}/${inst.quote}`, priceDec: 1, qtyDec: 8 };
    this.keys = reg(inst.id, 'Kraken', this.meta.wsSymbol, { depth: `WebSocket v2 book (depth ${KRAKEN_DEPTH}, CRC32 checksum)`, trades: 'WebSocket v2 trade', depthLimits: [`top ${KRAKEN_DEPTH} levels per side`, 'every update verified against the exchange checksum; a mismatch reloads the book'], tradeLimits: ['taker side exchange-reported'], depthFreq: 'push on change' });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  private subBook(raw: { send: (s: string) => void }) {
    raw.send(JSON.stringify({ method: 'subscribe', params: { channel: 'book', symbol: [this.meta.wsSymbol], depth: KRAKEN_DEPTH } }));
  }
  start() {
    this.stopped = false;
    this.ws = new ReconnectingWS({
      urls: ['wss://ws.kraken.com/v2'],
      staleMs: 30_000,
      onOpen: (raw) => {
        this.ready = false;
        provenance.status(this.keys.depth, 'resyncing');
        this.subBook(raw);
        raw.send(JSON.stringify({ method: 'subscribe', params: { channel: 'trade', symbol: [this.meta.wsSymbol] } }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
  }
  private resync() {
    provenance.gap(this.keys.depth);
    provenance.status(this.keys.depth, 'resyncing');
    this.ready = false;
    this.ws?.send({ method: 'unsubscribe', params: { channel: 'book', symbol: [this.meta.wsSymbol], depth: KRAKEN_DEPTH } });
    this.ws?.send({ method: 'subscribe', params: { channel: 'book', symbol: [this.meta.wsSymbol], depth: KRAKEN_DEPTH } });
  }
  /** keep only the subscribed depth; levels pushed out are not deleted by Kraken, so we delete them */
  private truncate(m: Map<number, number>, asc: boolean, out: Lv[]) {
    if (m.size <= KRAKEN_DEPTH) return;
    const ks = [...m.keys()].sort((x, y) => (asc ? x - y : y - x));
    for (const p of ks.slice(KRAKEN_DEPTH)) (m.delete(p), out.push([p, 0]));
  }
  private onMessage(m: any, recv: number) {
    if (m.channel === 'book') {
      const d = m.data?.[0];
      if (!d) return;
      const lv = (a: any[]): Lv[] => a.map((x) => [+x.price, +x.qty]);
      if (m.type === 'snapshot') {
        this.bids = new Map(lv(d.bids).map(([p, q]) => [p, q] as [number, number]));
        this.asks = new Map(lv(d.asks).map(([p, q]) => [p, q] as [number, number]));
        this.ready = true;
        if (d.checksum !== undefined && krakenChecksum(this.bids, this.asks, this.meta.priceDec ?? 1, this.meta.qtyDec ?? 8) !== d.checksum) return this.resync();
        provenance.tick(this.keys.depth, recv);
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: recv, bids: [...this.bids], asks: [...this.asks] });
        return;
      }
      if (!this.ready) return;
      const bids = lv(d.bids ?? []),
        asks = lv(d.asks ?? []);
      for (const [p, q] of bids) q > 0 ? this.bids.set(p, q) : this.bids.delete(p);
      for (const [p, q] of asks) q > 0 ? this.asks.set(p, q) : this.asks.delete(p);
      this.truncate(this.bids, false, bids);
      this.truncate(this.asks, true, asks);
      if (d.checksum !== undefined && krakenChecksum(this.bids, this.asks, this.meta.priceDec ?? 1, this.meta.qtyDec ?? 8) !== d.checksum) return this.resync();
      provenance.tick(this.keys.depth, recv);
      this.h.onDiff({ ts: Date.parse(d.timestamp) || recv, bids, asks });
    } else if (m.channel === 'trade' && (m.type === 'update' || m.type === 'snapshot')) {
      provenance.tick(this.keys.trades, recv);
      for (const x of m.data ?? []) {
        if (this.lastTid >= 0 && x.trade_id > this.lastTid + 1) provenance.gap(this.keys.trades);
        if (x.trade_id <= this.lastTid) continue;
        this.lastTid = x.trade_id;
        this.h.onTrade({ id: x.trade_id, ts: Date.parse(x.timestamp), price: +x.price, size: +x.qty, side: x.side === 'buy' ? 'buy' : 'sell' });
      }
    }
  }
  /** Kraken REST pages forward from a start time (nanoseconds), 1,000 trades a page */
  async backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, o: number) => void) {
    const pair = this.meta.restPair ?? this.inst.symbol;
    const out: Trade[] = [];
    let cursor = String(BigInt(Math.floor(since)) * 1_000_000n);
    for (let k = 0; k < 40 && !this.stopped; k++) {
      const j = await getJSON<any>(`https://api.kraken.com/0/public/Trades?pair=${pair}&since=${cursor}&count=1000`, { retries: 1 });
      const rows: any[] = (Object.entries(j.result ?? {}).find(([key]) => key !== 'last')?.[1] as any[]) ?? [];
      let done = !rows.length;
      for (const r of rows) {
        const id = +r[6];
        if (id >= Number(first.id)) {
          done = true;
          break;
        }
        out.push({ id, ts: Math.round(+r[2] * 1000), price: +r[0], size: +r[1], side: r[3] === 'b' ? 'buy' : 'sell' } as Trade);
      }
      onProgress?.(out.length, out[0]?.ts ?? 0);
      if (done || j.result?.last === cursor) break;
      cursor = j.result.last;
      await sleep(1100); // public limit ≈ 1 request a second
    }
    return out.filter((x) => x.ts >= since && x.ts <= first.ts);
  }
  stop() {
    this.stopped = true;
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

// ─────────────────────────────── BITSTAMP ───────────────────────────────
export class BitstampFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private diff = new SnapDiffer();
  private stopped = false;
  private sym: string;
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.sym = inst.symbol.toLowerCase();
    this.keys = reg(inst.id, 'Bitstamp', inst.symbol, { depth: 'WebSocket order_book (top 100 each push)', trades: 'WebSocket live_trades', depthLimits: ['top 100 levels per side', 'no sequence numbers: gaps cannot be detected', 'each push is a full top-100 book; changes are computed against the previous push'], tradeLimits: ['taker side exchange-reported (type 0 buy, 1 sell)'], depthFreq: '≈100 ms' });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  start() {
    this.stopped = false;
    this.ws = new ReconnectingWS({
      urls: ['wss://ws.bitstamp.net'],
      staleMs: 30_000,
      onOpen: (raw) => {
        this.diff.reset();
        provenance.status(this.keys.depth, 'resyncing');
        for (const c of [`order_book_${this.sym}`, `live_trades_${this.sym}`]) raw.send(JSON.stringify({ event: 'bts:subscribe', data: { channel: c } }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
  }
  private onMessage(m: any, recv: number) {
    if (m.event === 'bts:request_reconnect') {
      this.ws?.reconnect();
      return;
    }
    if (m.event === 'data' && m.channel?.startsWith('order_book_')) {
      const d = m.data;
      const lv = (a: string[][]): Lv[] => a.map((x) => [+x[0], +x[1]]);
      const r = this.diff.push(lv(d.bids), lv(d.asks));
      const ts = Math.round(+d.microtimestamp / 1000) || recv;
      provenance.tick(this.keys.depth, recv);
      if (r.snapshot) {
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts, bids: r.bids, asks: r.asks });
      } else if (r.bids.length || r.asks.length) this.h.onDiff({ ts, bids: r.bids, asks: r.asks });
    } else if (m.event === 'trade') {
      const d = m.data;
      provenance.tick(this.keys.trades, recv);
      this.h.onTrade({ id: d.id, ts: Math.round(+d.microtimestamp / 1000), price: +d.price, size: +d.amount, side: d.type === 0 ? 'buy' : 'sell' });
    }
  }
  /** the last hour of trades (Bitstamp REST has no CORS header: through the local data relay) */
  async backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, o: number) => void) {
    const rows = await getJSON<any[]>(`/proxy/data/bitstamp/transactions/${this.sym}/?time=hour`, { retries: 1 });
    const out = rows.map((r) => ({ id: +r.tid, ts: +r.date * 1000, price: +r.price, size: +r.amount, side: r.type === '0' || r.type === 0 ? 'buy' : 'sell' }) as Trade).filter((x) => x.ts >= since && Number(x.id) < Number(first.id));
    out.sort((a, b) => a.ts - b.ts || Number(a.id) - Number(b.id));
    onProgress?.(out.length, out[0]?.ts ?? 0);
    return out;
  }
  stop() {
    this.stopped = true;
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

// ─────────────────────────────── BITFINEX ───────────────────────────────
export class BitfinexFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private chans = new Map<number, 'book' | 'trades'>();
  private bookReady = false;
  private stopped = false;
  private wsSym: string;
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.wsSym = venueMeta.get(inst.id)?.wsSymbol ?? `t${inst.symbol}`;
    this.keys = reg(inst.id, 'Bitfinex', this.wsSym, { depth: 'WebSocket v2 book (P0, 250 levels)', trades: 'WebSocket v2 trades (te events)', depthLimits: ['250 price levels per side', 'prices have 5 significant digits (P0)', 'includes ORDER COUNT per level', 'no sequence check (not requested)'], tradeLimits: ['taker side from the amount sign'], depthFreq: 'push on change' });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  start() {
    this.stopped = false;
    this.ws = new ReconnectingWS({
      urls: ['wss://api-pub.bitfinex.com/ws/2'],
      staleMs: 30_000,
      onOpen: (raw) => {
        this.chans.clear();
        this.bookReady = false;
        provenance.status(this.keys.depth, 'resyncing');
        raw.send(JSON.stringify({ event: 'subscribe', channel: 'book', symbol: this.wsSym, prec: 'P0', freq: 'F0', len: '250' }));
        raw.send(JSON.stringify({ event: 'subscribe', channel: 'trades', symbol: this.wsSym }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
  }
  /** [price, count, amount] → a bid or ask level (count 0 removes it) */
  static level(x: number[]): { side: 1 | -1; lv: Lv } {
    const [p, c, a] = x;
    return { side: a > 0 ? 1 : -1, lv: c === 0 ? [p, 0] : [p, Math.abs(a), c] };
  }
  private onMessage(m: any, recv: number) {
    if (!Array.isArray(m)) {
      if (m.event === 'subscribed') this.chans.set(m.chanId, m.channel);
      else if (m.event === 'info' && m.code === 20051) this.ws?.reconnect(); // server restart: reconnect
      else if (m.event === 'info' && m.code === 20061) this.ws?.reconnect(); // maintenance over: resubscribe
      return;
    }
    const kind = this.chans.get(m[0]);
    if (m[1] === 'hb' || !kind) return;
    if (kind === 'book') {
      const rows: number[][] = Array.isArray(m[1][0]) ? m[1] : [m[1]];
      const bids: Lv[] = [],
        asks: Lv[] = [];
      for (const r of rows) {
        const { side, lv } = BitfinexFeed.level(r);
        (side > 0 ? bids : asks).push(lv);
      }
      provenance.tick(this.keys.depth, recv);
      if (Array.isArray(m[1][0])) {
        this.bookReady = true;
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: recv, bids, asks });
      } else if (this.bookReady) this.h.onDiff({ ts: recv, bids, asks });
    } else if (kind === 'trades' && m[1] === 'te') {
      const [id, ts, amt, price] = m[2];
      provenance.tick(this.keys.trades, recv);
      this.h.onTrade({ id, ts, price, size: Math.abs(amt), side: amt > 0 ? 'buy' : 'sell' });
    }
  }
  /** REST trade history, newest first, 10,000 a page (relay: Bitfinex REST has no CORS header) */
  async backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, o: number) => void) {
    const out: Trade[] = [];
    let end = first.ts;
    for (let k = 0; k < 10 && !this.stopped; k++) {
      const rows = await getJSON<number[][]>(`/proxy/data/bitfinex/trades/${this.wsSym}/hist?limit=10000&end=${end}&sort=-1`, { retries: 1 });
      if (!rows.length) break;
      for (const [id, ts, amt, price] of rows) if (ts >= since && id < Number(first.id)) out.push({ id, ts, price, size: Math.abs(amt), side: amt > 0 ? 'buy' : 'sell' } as Trade);
      const oldest = rows[rows.length - 1][1];
      onProgress?.(out.length, oldest);
      if (oldest < since || rows.length < 10000) break;
      end = oldest - 1;
      await sleep(2100); // 30 requests a minute
    }
    return out.sort((a, b) => a.ts - b.ts || Number(a.id) - Number(b.id));
  }
  stop() {
    this.stopped = true;
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

// ─────────────────────────────── HYPERLIQUID ───────────────────────────────
export class HyperliquidFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private diff = new SnapDiffer();
  private ping: Cancel | null = null;
  private stopped = false;
  private lastTs = 0;
  private seen = new Set<number>();
  private deep: [Lv[], Lv[]] = [[], []];
  private top: [Lv[], Lv[]] = [[], []];
  /** inner levels from the fast push, deeper ones from the slow push beyond the fast push's range */
  static compose(top: [Lv[], Lv[]], deep: [Lv[], Lv[]]): [Lv[], Lv[]] {
    if (!top[0].length && !top[1].length) return deep;
    const minBid = Math.min(...top[0].map((x) => x[0])),
      maxAsk = Math.max(...top[1].map((x) => x[0]));
    return [[...top[0], ...deep[0].filter((x) => x[0] < minBid)], [...top[1], ...deep[1].filter((x) => x[0] > maxAsk)]];
  }
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.keys = reg(inst.id, 'Hyperliquid', inst.symbol, { depth: 'WebSocket l2Book (fast top 5 + full top 20)', trades: 'WebSocket trades', depthLimits: ['top 20 levels per side only', 'levels 1-5 every ≈0.5 s; levels 6-20 refreshed only every ≈10-15 s (the exchange pushes the full book that rarely)', 'each push is a full top-20 book; changes are computed against the previous push', 'includes ORDER COUNT per level', 'USDC-margined: prices are USD, not USDT'], tradeLimits: ['taker side exchange-reported (B buy, A sell)', 'REST history holds only the last few trades: no backfill'], depthFreq: '≈0.5 s', coverage: 'from connect' });
    provenance.register({ key: `${inst.id}:mark`, source: 'WebSocket activeAssetCtx', exchange: 'Hyperliquid', instrument: inst.symbol, dataType: 'Mark, oracle, funding, open interest', kind: 'live', tsPrecision: 'ms', updateFrequency: 'push', coverage: 'live', limitations: ['funding is paid every hour; the rate shown is per hour', 'oracle price used as the index'] });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  start() {
    this.stopped = false;
    const coin = this.inst.symbol;
    this.ws = new ReconnectingWS({
      urls: ['wss://api.hyperliquid.xyz/ws'],
      staleMs: 70_000,
      onOpen: (raw) => {
        this.diff.reset();
        provenance.status(this.keys.depth, 'resyncing');
        // measured 2026-12-12: the plain book has 20 levels but is pushed only every 10-15 s; the fast one is pushed
        // every ≈0.54 s with 5 levels. Both are taken: the inner 5 from the fast push, levels 6-20 from the slow one.
        this.deep = [[], []];
        this.top = [[], []];
        for (const s of [{ type: 'l2Book', coin, fast: true }, { type: 'l2Book', coin }, { type: 'trades', coin }, { type: 'activeAssetCtx', coin }]) raw.send(JSON.stringify({ method: 'subscribe', subscription: s }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
    this.ping = every(() => this.ws?.send({ method: 'ping' }), 30_000); // idle connections are closed after 60 s
  }
  private onMessage(m: any, recv: number) {
    if (m.channel === 'l2Book') {
      const [b, a] = m.data.levels as { px: string; sz: string; n: number }[][];
      const lv = (x: { px: string; sz: string; n: number }[]): Lv[] => x.map((l) => [+l.px, +l.sz, l.n]);
      if (b.length > 5 || a.length > 5) this.deep = [lv(b), lv(a)];
      else this.top = [lv(b), lv(a)];
      const [bids, asks] = HyperliquidFeed.compose(this.top, this.deep);
      const r = this.diff.push(bids, asks);
      provenance.tick(this.keys.depth, recv);
      if (r.snapshot) {
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: m.data.time, bids: r.bids, asks: r.asks });
      } else if (r.bids.length || r.asks.length) this.h.onDiff({ ts: m.data.time, bids: r.bids, asks: r.asks });
    } else if (m.channel === 'trades') {
      provenance.tick(this.keys.trades, recv);
      for (const x of m.data) {
        // the first push repeats recent trades; trade ids are not ordered, so remember the recent ones
        if (x.time < this.lastTs - 5000 || this.seen.has(x.tid)) continue;
        this.seen.add(x.tid);
        if (this.seen.size > 5000) this.seen = new Set([...this.seen].slice(-2000));
        this.lastTs = Math.max(this.lastTs, x.time);
        this.h.onTrade({ id: x.tid, ts: x.time, price: +x.px, size: +x.sz, side: x.side === 'B' ? 'buy' : 'sell' });
      }
    } else if (m.channel === 'activeAssetCtx') {
      const c = m.data.ctx;
      provenance.tick(`${this.inst.id}:mark`, recv);
      const hour = 3600_000;
      this.h.onMark?.({ ts: recv, mark: +c.markPx, index: +c.oraclePx, funding: +c.funding, nextFunding: Math.ceil(recv / hour) * hour });
    }
  }
  stop() {
    this.stopped = true;
    this.ping?.();
    this.ws?.close();
    for (const k of [...Object.values(this.keys), `${this.inst.id}:mark`]) provenance.status(k, 'idle');
  }
}

// ─────────────────────────────── BITGET ───────────────────────────────
export class BitgetFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private seq = -1;
  private ping: Cancel | null = null;
  private stopped = false;
  private lastTid = '';
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.keys = reg(inst.id, 'Bitget', inst.symbol, { depth: 'WebSocket v2 books (500 levels, seq/pseq chain)', trades: 'WebSocket v2 trade', depthLimits: ['500 levels per side', 'a break in the seq/pseq chain reloads the book'], tradeLimits: ['taker side exchange-reported'], depthFreq: '≈100 ms' });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  private args(channels: string[]) {
    return channels.map((channel) => ({ instType: 'USDT-FUTURES', channel, instId: this.inst.symbol }));
  }
  start() {
    this.stopped = false;
    this.ws = new ReconnectingWS({
      urls: ['wss://ws.bitget.com/v2/ws/public'],
      staleMs: 40_000,
      onOpen: (raw) => {
        this.seq = -1;
        provenance.status(this.keys.depth, 'resyncing');
        raw.send(JSON.stringify({ op: 'subscribe', args: this.args(['books', 'trade', 'ticker']) }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
    // the server expects the plain text "ping" at least every 30 s
    this.ping = every(() => this.ws?.sendRaw('ping'), 25_000);
  }
  private resub() {
    provenance.gap(this.keys.depth);
    provenance.status(this.keys.depth, 'resyncing');
    this.seq = -1;
    this.ws?.send({ op: 'unsubscribe', args: this.args(['books']) });
    this.ws?.send({ op: 'subscribe', args: this.args(['books']) });
  }
  private onMessage(m: any, recv: number) {
    const ch = m.arg?.channel;
    if (!m.data || !ch) return;
    if (ch === 'books') {
      const d = m.data[0];
      const lv = (a: string[][]): Lv[] => a.map((x) => [+x[0], +x[1]]);
      if (m.action === 'snapshot') {
        this.seq = +d.seq;
        provenance.tick(this.keys.depth, recv);
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: +d.ts, seq: this.seq, bids: lv(d.bids), asks: lv(d.asks) });
        return;
      }
      if (this.seq < 0) return;
      if (+d.pseq !== this.seq) return this.resub();
      this.seq = +d.seq;
      provenance.tick(this.keys.depth, recv);
      this.h.onDiff({ ts: +d.ts, bids: lv(d.bids), asks: lv(d.asks) });
    } else if (ch === 'trade') {
      provenance.tick(this.keys.trades, recv);
      // newest first in a push; a snapshot push repeats recent trades
      const rows = [...m.data].sort((a: any, b: any) => +a.ts - +b.ts);
      for (const x of rows) {
        if (m.action === 'snapshot' || x.tradeId === this.lastTid) continue;
        this.lastTid = x.tradeId;
        this.h.onTrade({ id: x.tradeId, ts: +x.ts, price: +x.price, size: +x.size, side: x.side === 'buy' ? 'buy' : 'sell' });
      }
    } else if (ch === 'ticker') {
      const d = m.data[0];
      if (d.markPrice && d.fundingRate !== undefined) this.h.onMark?.({ ts: +m.ts || recv, mark: +d.markPrice, index: +d.indexPrice, funding: +d.fundingRate, nextFunding: +d.nextFundingTime });
    }
  }
  /** REST fills history pages backward by time, 1,000 a page */
  async backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, o: number) => void) {
    const out: Trade[] = [];
    let end = first.ts - 1;
    for (let k = 0; k < 20 && !this.stopped; k++) {
      const j = await getJSON<any>(`https://api.bitget.com/api/v2/mix/market/fills-history?symbol=${this.inst.symbol}&productType=USDT-FUTURES&limit=1000&endTime=${end}`, { retries: 1 });
      const rows: any[] = j.data ?? [];
      if (!rows.length) break;
      let oldest = Infinity;
      for (const x of rows) {
        const ts = +x.ts;
        oldest = Math.min(oldest, ts);
        if (ts >= since && ts < first.ts) out.push({ id: x.tradeId, ts, price: +x.price, size: +x.size, side: x.side === 'buy' ? 'buy' : 'sell' } as Trade);
      }
      onProgress?.(out.length, oldest);
      if (oldest <= since || rows.length < 1000) break;
      end = oldest - 1;
      await sleep(150);
    }
    return out.sort((a, b) => a.ts - b.ts);
  }
  stop() {
    this.stopped = true;
    this.ping?.();
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

// ─────────────────────────────── UPBIT ───────────────────────────────
export class UpbitFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private diff = new SnapDiffer();
  private ping: Cancel | null = null;
  private stopped = false;
  private lastSid = 0;
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.keys = reg(inst.id, 'Upbit', inst.symbol, { depth: 'WebSocket orderbook (15 levels each push)', trades: 'WebSocket trade', depthLimits: ['top 15 levels per side only', 'prices in KRW', 'each push is a full book; changes are computed against the previous push'], tradeLimits: ['taker side exchange-reported (BID buy, ASK sell)', 'prices in KRW'], depthFreq: 'push on change' });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  start() {
    this.stopped = false;
    const code = this.inst.symbol;
    this.ws = new ReconnectingWS({
      urls: ['wss://api.upbit.com/websocket/v1'],
      staleMs: 60_000,
      onOpen: (raw) => {
        this.diff.reset();
        provenance.status(this.keys.depth, 'resyncing');
        raw.send(JSON.stringify([{ ticket: `veltrix-${Math.random().toString(36).slice(2)}` }, { type: 'trade', codes: [code] }, { type: 'orderbook', codes: [code] }, { format: 'SIMPLE' }]));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
    this.ping = every(() => this.ws?.sendRaw('PING'), 60_000);
  }
  private onMessage(m: any, recv: number) {
    if (m.ty === 'orderbook') {
      const bids: Lv[] = m.obu.map((u: any) => [u.bp, u.bs]);
      const asks: Lv[] = m.obu.map((u: any) => [u.ap, u.as]);
      const r = this.diff.push(bids, asks);
      provenance.tick(this.keys.depth, recv);
      if (r.snapshot) {
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: m.tms, bids: r.bids, asks: r.asks });
      } else if (r.bids.length || r.asks.length) this.h.onDiff({ ts: m.tms, bids: r.bids, asks: r.asks });
    } else if (m.ty === 'trade') {
      if (m.st === 'SNAPSHOT' || m.sid <= this.lastSid) return; // the snapshot repeats the last trade
      this.lastSid = m.sid;
      provenance.tick(this.keys.trades, recv);
      this.h.onTrade({ id: m.sid, ts: m.ttms, price: m.tp, size: m.tv, side: m.ab === 'BID' ? 'buy' : 'sell' });
    }
  }
  /** REST ticks page backward by sequential id, 500 a page */
  async backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, o: number) => void) {
    const out: Trade[] = [];
    let cursor = String(first.id);
    for (let k = 0; k < 30 && !this.stopped; k++) {
      const rows = await getJSON<any[]>(`https://api.upbit.com/v1/trades/ticks?market=${this.inst.symbol}&count=500&cursor=${cursor}`, { retries: 1 });
      if (!rows.length) break;
      for (const x of rows) if (x.timestamp >= since) out.push({ id: x.sequential_id, ts: x.timestamp, price: x.trade_price, size: x.trade_volume, side: x.ask_bid === 'BID' ? 'buy' : 'sell' } as Trade);
      const last = rows[rows.length - 1];
      onProgress?.(out.length, last.timestamp);
      if (last.timestamp < since || rows.length < 500) break;
      cursor = String(last.sequential_id);
      await sleep(150);
    }
    return out.filter((x) => Number(x.id) < Number(first.id)).sort((a, b) => a.ts - b.ts);
  }
  stop() {
    this.stopped = true;
    this.ping?.();
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

registerFeed('KRAKEN', (i, h) => new KrakenFeed(i, h));
registerFeed('BITSTAMP', (i, h) => new BitstampFeed(i, h));
registerFeed('BITFINEX', (i, h) => new BitfinexFeed(i, h));
registerFeed('HYPER', (i, h) => new HyperliquidFeed(i, h));
registerFeed('BITGET', (i, h) => new BitgetFeed(i, h));
registerFeed('UPBIT', (i, h) => new UpbitFeed(i, h));
