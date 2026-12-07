/**
 * Bybit, OKX and Coinbase streaming connectors (public, unauthenticated).
 * Formats and continuity rules verified live 2026-11-29:
 *  - Bybit v5 `orderbook.200` snapshot + deltas, `u` strictly +1 per message; `publicTrade` S = taker side.
 *  - OKX v5 `books` (400 lvls) [px, contracts, _, numOrders], seqId/prevSeqId chain; `trades` side = taker side.
 *  - Coinbase `level2_batch` (served as top-50 `level2_50`), `matches` side = MAKER side (taker is opposite);
 *    `full`/`level3` WS now require auth, but REST `book?level=3` (every resting order) is public → polled.
 */
import { every, type Cancel } from '../core/clock';
import { TradeImpactTracker } from '../engines/bookmapAddons';
import type { DepthDiff, Instrument, LevelUpdate, Trade } from '../core/types';
import { registerFeed, type FeedHandlers, type MarketFeed, type MboSnapshot } from './feeds';
import { provenance } from './provenance';
import { getJSON, ReconnectingWS, sleep } from './ws';

function reg(id: string, ex: string, sym: string, extra: { depth: string; trades: string; depthLimits: string[]; tradeLimits: string[]; depthFreq: string }) {
  const keys = { trades: `${id}:trades`, depth: `${id}:depth`, mark: `${id}:mark`, liq: `${id}:liq`, mbo: `${id}:mbo` };
  provenance.register({ key: keys.trades, source: extra.trades, exchange: ex, instrument: sym, dataType: 'Trades', kind: 'live', tsPrecision: 'ms', updateFrequency: 'real-time push', coverage: 'from connect (+ limited REST backfill)', limitations: extra.tradeLimits });
  provenance.register({ key: keys.depth, source: extra.depth, exchange: ex, instrument: sym, dataType: 'L2 order book', kind: 'live', tsPrecision: 'ms', updateFrequency: extra.depthFreq, coverage: 'live only — no historical order book', limitations: extra.depthLimits });
  return keys;
}

const side = (s: string): 'buy' | 'sell' => (s.toLowerCase() === 'buy' ? 'buy' : 'sell');

// ─────────────────────────────── BYBIT ───────────────────────────────
export class BybitFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private lastU = -1;
  private ping: Cancel | null = null;
  private stopped = false;
  private tick: { mark?: number; index?: number; funding?: number; next?: number } = {};
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.keys = reg(inst.id, 'Bybit', inst.symbol, { depth: 'WebSocket orderbook.200 (snapshot + deltas)', trades: 'WebSocket publicTrade', depthLimits: ['200 levels per side', 'MBP only'], tradeLimits: ['taker side exchange-reported'], depthFreq: '≈100 ms' });
    provenance.register({ key: this.keys.liq, source: 'WebSocket allLiquidation', exchange: 'Bybit', instrument: inst.symbol, dataType: 'Liquidations', kind: 'live', tsPrecision: 'ms', updateFrequency: 'push', coverage: 'live only', limitations: [] });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  private sub(ws: { send: (o: any) => void }) {
    const s = this.inst.symbol;
    ws.send({ op: 'subscribe', args: [`orderbook.200.${s}`, `publicTrade.${s}`, `tickers.${s}`, `allLiquidation.${s}`] });
  }
  start() {
    this.stopped = false;
    this.ws = new ReconnectingWS({
      urls: ['wss://stream.bybit.com/v5/public/linear'],
      staleMs: 30_000,
      onOpen: (raw) => {
        this.lastU = -1;
        provenance.status(this.keys.depth, 'resyncing');
        raw.send(JSON.stringify({ op: 'subscribe', args: [`orderbook.200.${this.inst.symbol}`, `publicTrade.${this.inst.symbol}`, `tickers.${this.inst.symbol}`, `allLiquidation.${this.inst.symbol}`] }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
    this.ping = every(() => this.ws?.send({ op: 'ping' }), 20_000);
  }
  private resubBook() {
    const s = this.inst.symbol;
    this.ws?.send({ op: 'unsubscribe', args: [`orderbook.200.${s}`] });
    this.ws?.send({ op: 'subscribe', args: [`orderbook.200.${s}`] });
    this.lastU = -1;
    provenance.status(this.keys.depth, 'resyncing');
  }
  private onMessage(m: any, recv: number) {
    const t: string = m.topic ?? '';
    if (t.startsWith('orderbook')) {
      const d = m.data;
      const lv = (a: string[][]): LevelUpdate[] => a.map((x) => [+x[0], +x[1]]);
      if (m.type === 'snapshot') {
        this.lastU = d.u;
        provenance.tick(this.keys.depth, recv);
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: m.ts, seq: d.u, bids: lv(d.b), asks: lv(d.a) });
      } else {
        if (this.lastU < 0) return; // awaiting snapshot
        if (d.u <= this.lastU) return;
        if (d.u !== this.lastU + 1) {
          provenance.gap(this.keys.depth);
          this.resubBook();
          return;
        }
        this.lastU = d.u;
        provenance.tick(this.keys.depth, recv);
        this.h.onDiff({ ts: m.ts, bids: lv(d.b), asks: lv(d.a), lastSeq: d.u });
      }
    } else if (t.startsWith('publicTrade')) {
      provenance.tick(this.keys.trades, recv);
      for (const x of m.data) this.h.onTrade({ id: x.i, ts: x.T, price: +x.p, size: +x.v, side: side(x.S) });
    } else if (t.startsWith('tickers')) {
      const d = m.data;
      if (d.markPrice) this.tick.mark = +d.markPrice;
      if (d.indexPrice) this.tick.index = +d.indexPrice;
      if (d.fundingRate) this.tick.funding = +d.fundingRate;
      if (d.nextFundingTime) this.tick.next = +d.nextFundingTime;
      if (this.tick.mark && this.tick.funding !== undefined) this.h.onMark?.({ ts: m.ts, mark: this.tick.mark, index: this.tick.index ?? NaN, funding: this.tick.funding, nextFunding: this.tick.next ?? 0 });
    } else if (t.startsWith('allLiquidation')) {
      provenance.tick(this.keys.liq, recv);
      // S = position side: Buy → a LONG was liquidated (closed by a sell)
      for (const x of m.data) this.h.onLiquidation?.({ ts: x.T, side: x.S === 'Buy' ? 'sell' : 'buy', price: +x.p, size: +x.v });
    }
  }
  /** Bybit REST exposes only the most recent 1000 trades */
  async backfill(first: Trade, since: number, onProgress?: (n: number, o: number) => void) {
    const j = await getJSON<any>(`https://api.bybit.com/v5/market/recent-trade?category=linear&symbol=${this.inst.symbol}&limit=1000`);
    const out = (j.result?.list ?? []).map((x: any) => ({ id: x.execId, ts: +x.time, price: +x.price, size: +x.size, side: side(x.side) })).filter((x: Trade) => x.ts < first.ts && x.ts >= since);
    out.sort((a: Trade, b: Trade) => a.ts - b.ts);
    onProgress?.(out.length, out[0]?.ts ?? 0);
    return out;
  }
  stop() {
    this.stopped = true;
    this.ping?.();
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

// ─────────────────────────────── OKX ───────────────────────────────
export class OkxFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private seq = -1;
  private ping: Cancel | null = null;
  private stopped = false;
  private ct: number;
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.ct = inst.multiplier || 1; // contracts → base units
    this.keys = reg(inst.id, 'OKX', inst.symbol, { depth: 'WebSocket books (400 levels, seqId chain)', trades: 'WebSocket trades', depthLimits: ['400 levels per side', 'sizes converted from contracts (ctVal ' + this.ct + ')', 'includes ORDER COUNT per level'], tradeLimits: ['taker side exchange-reported'], depthFreq: '≈100 ms' });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.ws;
  }
  private subs() {
    const i = this.inst.symbol;
    return [
      { channel: 'books', instId: i },
      { channel: 'trades', instId: i },
      { channel: 'mark-price', instId: i },
      { channel: 'funding-rate', instId: i },
    ];
  }
  private funding = { rate: NaN, next: 0 };
  start() {
    this.stopped = false;
    this.ws = new ReconnectingWS({
      urls: ['wss://ws.okx.com:443/ws/v5/public', 'wss://wsaws.okx.com:443/ws/v5/public'],
      staleMs: 30_000,
      onOpen: (raw) => {
        this.seq = -1;
        provenance.status(this.keys.depth, 'resyncing');
        raw.send(JSON.stringify({ op: 'subscribe', args: this.subs() }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
    this.ping = every(() => {
      try {
        (this.ws as any)?.ws?.send('ping');
      } catch {
        /* ignore */
      }
    }, 25_000);
  }
  private resubBook() {
    const a = [{ channel: 'books', instId: this.inst.symbol }];
    this.ws?.send({ op: 'unsubscribe', args: a });
    this.ws?.send({ op: 'subscribe', args: a });
    this.seq = -1;
    provenance.status(this.keys.depth, 'resyncing');
  }
  private onMessage(m: any, recv: number) {
    const ch = m.arg?.channel;
    if (!m.data || !ch) return;
    const lv = (a: string[][]): LevelUpdate[] => a.map((x) => [+x[0], +x[1] * this.ct, x[3] !== undefined ? +x[3] : undefined]);
    if (ch === 'books') {
      const d = m.data[0];
      if (m.action === 'snapshot') {
        this.seq = d.seqId;
        provenance.tick(this.keys.depth, recv);
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: +d.ts, seq: d.seqId, bids: lv(d.bids), asks: lv(d.asks) });
      } else {
        if (this.seq < 0) return;
        if (d.prevSeqId !== this.seq) {
          provenance.gap(this.keys.depth);
          this.resubBook();
          return;
        }
        this.seq = d.seqId;
        provenance.tick(this.keys.depth, recv);
        const diff: DepthDiff = { ts: +d.ts, bids: lv(d.bids), asks: lv(d.asks), lastSeq: d.seqId, prevSeq: d.prevSeqId };
        this.h.onDiff(diff);
      }
    } else if (ch === 'trades') {
      provenance.tick(this.keys.trades, recv);
      for (const x of m.data) this.h.onTrade({ id: x.tradeId, ts: +x.ts, price: +x.px, size: +x.sz * this.ct, side: side(x.side) });
    } else if (ch === 'funding-rate') {
      const d = m.data[0];
      this.funding = { rate: +d.fundingRate, next: +d.fundingTime };
    } else if (ch === 'mark-price') {
      const d = m.data[0];
      if (isFinite(this.funding.rate)) this.h.onMark?.({ ts: +d.ts, mark: +d.markPx, index: NaN, funding: this.funding.rate, nextFunding: this.funding.next });
    }
  }
  /** OKX history-trades: 100 per page, paginated by tradeId; capped to keep start-up quick */
  async backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, o: number) => void) {
    const out: Trade[] = [];
    let after = String(first.id ?? '');
    for (let k = 0; k < 40 && after; k++) {
      const j = await getJSON<any>(`https://www.okx.com/api/v5/market/history-trades?instId=${this.inst.symbol}&limit=100&type=1&after=${after}`);
      const rows = j.data ?? [];
      if (!rows.length) break;
      for (const x of rows) out.push({ id: x.tradeId, ts: +x.ts, price: +x.px, size: +x.sz * this.ct, side: side(x.side) } as Trade);
      after = rows[rows.length - 1].tradeId;
      onProgress?.(out.length, +rows[rows.length - 1].ts);
      if (+rows[rows.length - 1].ts < since) break;
      await sleep(110); // 20 req / 2 s
    }
    return out.filter((x) => x.ts >= since && x.ts <= first.ts).sort((a, b) => a.ts - b.ts);
  }
  stop() {
    this.stopped = true;
    this.ping?.();
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

// ─────────────────────────────── COINBASE ───────────────────────────────
export class CoinbaseFeed implements MarketFeed {
  ws: ReconnectingWS | null = null;
  keys;
  private stopped = false;
  private lastTradeId = -1;
  private mboTimer: Cancel | null = null;
  private book = false;
  /** resting orders from the last level-3 snapshot: id → order and executed volume since */
  orders = new Map<string, { side: 1 | -1; price: number; size: number; exec: number; seen: number }>();
  /** size at/above which a resting order counts as "large": max(p99, 10× median) of the snapshot */
  largeOrder = Infinity;
  /** Trade Impact: groups matches by taker order id; large = the snapshot's large-order size */
  impact = new TradeImpactTracker(0, Infinity, 20, (t) => this.h.onTape?.(t));
  /** orders that vanished between two level-3 snapshots without being fully filled = cancelled (Tradermap "canceled book") */
  cancels: { ts: number; side: 1 | -1; price: number; size: number }[] = [];
  /** time of the last level-3 snapshot (cancellations are only known at snapshot resolution) */
  lastL3 = 0;
  private impactTimer: Cancel | null = null;
  makerStats = { matched: 0, unmatched: 0 };
  constructor(public inst: Instrument, private h: FeedHandlers) {
    this.keys = reg(inst.id, 'Coinbase', inst.symbol, { depth: 'WebSocket level2_batch (served as level2_50)', trades: 'WebSocket matches', depthLimits: ['top 50 levels per side only (public channel)', 'no sequence numbers on public L2 — gaps cannot be detected'], tradeLimits: ['match side is the MAKER side; Veltrix converts to aggressor side', 'maker/taker order ids published'], depthFreq: '≈50 ms batches' });
    provenance.register({ key: this.keys.mbo, source: 'REST book?level=3 (polled)', exchange: 'Coinbase', instrument: inst.symbol, dataType: 'Market-by-order snapshot (every resting order)', kind: 'live', tsPrecision: 'ms', updateFrequency: 'polled (off by default; DOM › MBO)', coverage: 'periodic snapshots only', limitations: ['snapshot polling, not a stream — orders between polls are not observed', '≈6 MB per snapshot for BTC-USD'], status: 'idle' });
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
      urls: ['wss://ws-feed.exchange.coinbase.com'],
      staleMs: 30_000,
      onOpen: (raw) => {
        this.book = false;
        provenance.status(this.keys.depth, 'resyncing');
        raw.send(JSON.stringify({ type: 'subscribe', product_ids: [this.inst.symbol], channels: ['level2_batch', 'matches', 'heartbeat'] }));
      },
      onStatus: (st) => !this.stopped && st !== 'open' && (provenance.status(this.keys.trades, 'down'), provenance.status(this.keys.depth, 'down'), this.h.onStatus?.(st)),
      onMessage: (m, recv) => this.onMessage(m, recv),
    });
    this.ws.connect();
  }
  private onMessage(m: any, recv: number) {
    switch (m.type) {
      case 'snapshot':
        this.book = true;
        provenance.tick(this.keys.depth, recv);
        provenance.status(this.keys.depth, 'ok');
        this.h.onSnapshot({ ts: recv, bids: m.bids.map((x: string[]) => [+x[0], +x[1]]), asks: m.asks.map((x: string[]) => [+x[0], +x[1]]) });
        break;
      case 'l2update': {
        if (!this.book) return;
        provenance.tick(this.keys.depth, recv);
        const bids: LevelUpdate[] = [],
          asks: LevelUpdate[] = [];
        for (const [s, p, q] of m.changes) (s === 'buy' ? bids : asks).push([+p, +q]);
        this.h.onDiff({ ts: Date.parse(m.time) || recv, bids, asks });
        break;
      }
      case 'match':
      case 'last_match': {
        provenance.tick(this.keys.trades, recv);
        if (this.lastTradeId >= 0 && m.trade_id > this.lastTradeId + 1) provenance.gap(this.keys.trades);
        if (m.trade_id <= this.lastTradeId) return;
        this.lastTradeId = m.trade_id;
        // Coinbase `side` is the MAKER side → aggressor is the opposite
        const ts = Date.parse(m.time);
        this.h.onTrade({ id: m.trade_id, ts, price: +m.price, size: +m.size, side: m.side === 'buy' ? 'sell' : 'buy' });
        if (m.type === 'match' && m.taker_order_id && m.maker_order_id) {
          // resting order as known BEFORE this fill (from the last level-3 snapshot, if polled)
          const o = this.orders.get(m.maker_order_id);
          this.impact.fill(m.taker_order_id, m.maker_order_id, ts, +m.price, +m.size, m.side === 'buy' ? -1 : 1, o ? { size: o.size, exec: o.exec, placed: o.seen } : undefined);
          this.impactTimer ??= every(() => this.impact.flushIfIdle(Date.now(), 300), 300);
        }
        if (m.type === 'match' && m.maker_order_id && this.orders.size) this.onMakerMatch(m.maker_order_id, ts, +m.price, +m.size);
        break;
      }
    }
  }
  /** keep every resting order of the snapshot so later matches can be attributed to it */
  indexOrders(j: { bids: [string, string, string][]; asks: [string, string, string][] }) {
    const next = new Map<string, { side: 1 | -1; price: number; size: number; exec: number; seen: number }>();
    const sizes: number[] = [];
    const now = Date.now();
    for (const [arr, sd] of [
      [j.bids, 1],
      [j.asks, -1],
    ] as const)
      for (const [p, q, id] of arr) {
        const prev = this.orders.get(id);
        next.set(id, { side: sd, price: +p, size: +q, exec: prev?.exec ?? 0, seen: prev?.seen ?? now });
        sizes.push(+q);
      }
    // cancellations since the previous snapshot: present before, absent now, not fully executed by public matches
    if (this.orders.size) {
      for (const [id, o] of this.orders)
        if (!next.has(id) && o.size - o.exec > 1e-12) this.cancels.push({ ts: now, side: o.side, price: o.price, size: o.size - o.exec });
      if (this.cancels.length > 50_000) this.cancels.splice(0, 10_000);
    }
    this.lastL3 = now;
    sizes.sort((a, b) => a - b);
    // "large" = top 1% AND at least 10× the median order (guards against degenerate distributions)
    this.largeOrder = sizes.length ? Math.max(sizes[Math.floor(sizes.length * 0.99)], 10 * sizes[sizes.length >> 1]) : Infinity;
    this.impact.largeSize = this.largeOrder;
    this.orders = next;
  }

  /**
   * OBSERVED order-level event: a public match names the maker order id; if that order
   * was in the last level-3 snapshot we know its size, so we can report how much of a
   * specific large resting order has been consumed. Orders placed after the snapshot are
   * unknown until the next poll.
   */
  onMakerMatch(id: string, ts: number, price: number, size: number) {
    const o = this.orders.get(id);
    if (!o) {
      this.makerStats.unmatched++;
      return;
    }
    this.makerStats.matched++;
    o.exec += size;
    if (o.size < this.largeOrder) return;
    const pct = Math.min(1, o.exec / o.size);
    this.h.onMakerFill?.({
      ts,
      kind: 'large-order-fill',
      side: o.side > 0 ? 'bid' : 'ask',
      price,
      size,
      certainty: 'observed',
      detail: `resting ${o.side > 0 ? 'bid' : 'ask'} order ${o.size.toFixed(4)} (≥ max(p99, 10× median), id …${id.slice(-6)}) hit for ${size.toFixed(4)} — ${(pct * 100).toFixed(0)}% consumed${pct >= 1 ? ' (fully filled)' : ''}`,
    });
  }

  async backfill(first: Trade & { id?: number | string }, since: number, onProgress?: (n: number, o: number) => void) {
    const out: Trade[] = [];
    let after = Number(first.id);
    for (let k = 0; k < 30 && after > 1; k++) {
      const r = await fetch(`https://api.exchange.coinbase.com/products/${this.inst.symbol}/trades?limit=1000&after=${after}`);
      if (!r.ok) break;
      const rows: any[] = await r.json();
      if (!rows.length) break;
      for (const x of rows) out.push({ id: x.trade_id, ts: Date.parse(x.time), price: +x.price, size: +x.size, side: x.side === 'buy' ? 'sell' : 'buy' } as Trade);
      after = rows[rows.length - 1].trade_id;
      onProgress?.(out.length, out[out.length - 1].ts);
      if (out[out.length - 1].ts < since) break;
      await sleep(120);
    }
    return out.filter((x) => x.ts >= since && Number(x.id) < Number(first.id)).sort((a, b) => a.ts - b.ts);
  }
  /** periodic full order-by-order snapshot → per-level order count / largest order */
  setMbo(on: boolean, intervalMs = 20_000) {
    this.mboTimer?.();
    this.mboTimer = null;
    provenance.status(this.keys.mbo, on ? 'connecting' : 'idle');
    if (!on) return;
    const poll = async () => {
      try {
        const j = await getJSON<any>(`https://api.exchange.coinbase.com/products/${this.inst.symbol}/book?level=3`, { timeoutMs: 20_000, retries: 0 });
        const snap = mboFromL3(j, this.inst.tickSize);
        this.indexOrders(j);
        provenance.tick(this.keys.mbo);
        this.h.onMbo?.(snap);
      } catch (e) {
        provenance.status(this.keys.mbo, 'degraded');
      }
    };
    poll();
    this.mboTimer = every(poll, intervalMs);
  }
  stop() {
    this.stopped = true;
    this.mboTimer?.();
    this.impactTimer?.();
    this.impactTimer = null;
    this.impact.flush();
    this.ws?.close();
    for (const k of Object.values(this.keys)) provenance.status(k, 'idle');
  }
}

/** summarise a level-3 book: per price level → order count, largest single order, total */
export function mboFromL3(j: { bids: [string, string, string][]; asks: [string, string, string][] }, tick: number): MboSnapshot {
  const levels: MboSnapshot['levels'] = new Map();
  let orders = 0;
  for (const [arr, sd] of [
    [j.bids, 1],
    [j.asks, -1],
  ] as const) {
    for (const [p, q] of arr) {
      const pi = Math.round(+p / tick);
      const sz = +q;
      let l = levels.get(pi);
      if (!l) levels.set(pi, (l = { side: sd, count: 0, max: 0, total: 0 }));
      l.count++;
      l.total += sz;
      if (sz > l.max) l.max = sz;
      orders++;
    }
  }
  return { ts: Date.now(), levels, orders };
}

registerFeed('BYBIT', (i, h) => new BybitFeed(i, h));
registerFeed('OKX', (i, h) => new OkxFeed(i, h));
registerFeed('COINBASE', (i, h) => new CoinbaseFeed(i, h));
