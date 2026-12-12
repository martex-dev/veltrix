import { every, type Cancel } from '../core/clock';
import { isAggregate } from './instruments';
/**
 * MarketSession — the per-instrument hub every panel shares.
 *
 *   feed (live Binance | replay) ─▶ ingest*() ─▶ TradeStore (truth)
 *                                              ├▶ OrderBook ─▶ DomEngine, HeatmapHistory, FlowDetector
 *                                              ├▶ TapeEngine ─▶ FlowDetector (prints)
 *                                              └▶ Recorder (optional)
 *
 * Engines never talk to the network; replay feeds the very same ingest
 * methods, which is what makes replay deterministic.
 */
import { shared } from '../core/shared';
import type { DataKind, DepthDiff, DepthSnapshot, Instrument, Trade } from '../core/types';
import { Emitter } from '../core/emitter';
import { TradeStore } from '../engines/tradeStore';
import { OrderBook } from '../engines/orderbook';
import { DomEngine } from '../engines/dom';
import { TapeEngine } from '../engines/tape';
import { HeatmapHistory } from '../engines/heatmap';
import { FlowDetector, type FlowEvent } from '../engines/orderflow';
import { VwapCalc } from '../engines/profile';
import { QuoteHistory } from '../engines/quotes';
import './binance';
import './venues';
import './venues2';
import { setAggregateDeps } from './aggregate';
import { getInstrument } from './instruments';
import { createFeed, type MarketFeed, type MboSnapshot } from './feeds';
import type { LevelChange } from '../engines/orderbook';
import { Recorder, type RecEvent } from './recorder';
import type { Tape } from '../engines/bookmapAddons';
import { provenance } from './provenance';

export interface MarkInfo {
  ts: number;
  mark: number;
  index: number;
  funding: number;
  nextFunding: number;
}
export interface Liq {
  ts: number;
  side: 'buy' | 'sell';
  price: number;
  size: number;
}

/** global hooks: paper trading & alerts observe every session exactly once */
export const sessionHooks = {
  trade: new Set<(s: MarketSession, t: Trade) => void>(),
  mark: new Set<(s: MarketSession, m: MarkInfo) => void>(),
  flow: new Set<(s: MarketSession, e: FlowEvent) => void>(),
  /** observed tapes (all fills of one taker order id; Coinbase) */
  tape: new Set<(s: MarketSession, t: Tape) => void>(),
};

type Events = { trade: Trade; book: number; levels: { ts: number; changes: LevelChange[]; snapshot: boolean }; flow: FlowEvent; mark: MarkInfo; liq: Liq; status: string; reset: void; mbo: MboSnapshot };

export class MarketSession extends Emitter<Events> {
  id: string;
  inst: Instrument;
  kind: DataKind;
  store = new TradeStore(1_500_000);
  book: OrderBook;
  dom = new DomEngine();
  tape = new TapeEngine({ reconstruct: true, windowMs: 0, capacity: 8000 });
  heat: HeatmapHistory;
  flow = new FlowDetector();
  /** best bid and ask over time */
  quotes = new QuoteHistory();
  dayVwap = new VwapCalc();
  private vwapDay = -1;
  mark: MarkInfo | null = null;
  liqs: Liq[] = [];
  /** Trade Impact tapes (order-level venues only: Coinbase) */
  tapes: Tape[] = [];
  feed: MarketFeed | null = null;
  /** latest market-by-order summary (Coinbase L3 snapshot polling) */
  mbo: MboSnapshot | null = null;
  recorder: Recorder | null = null;
  refs = 0;
  version = 0;
  bookVersion = 0;
  status = 'idle';
  backfill = { state: 'idle' as 'idle' | 'running' | 'done' | 'error' | 'off', count: 0, oldest: 0, error: '' };
  /** virtual clock; for live = wall clock, for replay = last event time */
  private replayClock = 0;
  private firstLive: (Trade & { id?: number | string }) | null = null;
  private lastPrintCount = 0;
  private largeTh = Infinity;
  private heatTimer: Cancel | null = null;
  stats = { trades: 0, diffs: 0, startedAt: Date.now() };

  constructor(inst: Instrument, kind: DataKind = 'live') {
    super();
    this.id = inst.id;
    this.inst = inst;
    this.kind = kind;
    this.book = new OrderBook(inst.tickSize);
    // heatmap bucket: ~0.002% of price, rounded to a tick multiple (≈ $1 for BTC at 60k with 0.1 tick)
    this.heat = new HeatmapHistory({ intervalMs: 250, capacity: 14_400, bucketTicks: 1, rangeFrac: 0.03 });
    if (isAggregate(inst.id)) {
      this.book.allowCross = true;
      this.tape.opts.reconstruct = false; // never merge prints from different venues
    }
    this.flow.onEvent((e) => {
      this.emit('flow', e);
      for (const h of sessionHooks.flow) h(this, e);
    });
  }

  now() {
    return this.kind === 'replay' ? this.replayClock : Date.now();
  }

  /** choose heatmap storage bucket once price is known */
  private configureHeat(price: number) {
    const target = price * 0.00002;
    const bt = Math.max(1, Math.round(target / this.inst.tickSize));
    if (this.heat.opts.bucketTicks !== bt) {
      this.heat.opts.bucketTicks = bt;
      this.heat.clear();
    }
  }

  // ───────────────────────────── ingest ─────────────────────────────

  ingestTrade(t: Trade & { id?: number | string }, opts: { historical?: boolean } = {}) {
    if (this.kind === 'replay') this.replayClock = t.ts;
    this.recorder?.push({ k: 't', d: t });
    if (!this.store.length) this.configureHeat(t.price);
    this.store.push(t);
    this.stats.trades++;
    const pi = this.book.toPi(t.price);
    const sd = t.side === 'buy' ? 1 : -1;
    this.dom.onTrade(t.ts, pi, t.size, sd);
    this.tape.onTrade(t.ts, t.price, t.size, t.side, t.venue);
    const day = Math.floor(t.ts / 86400000);
    if (day !== this.vwapDay) {
      this.vwapDay = day;
      this.dayVwap.reset();
    }
    this.dayVwap.add(t.price, t.size);
    if (!opts.historical) {
      // a new print means the previous one is complete → evaluate it
      if (this.tape.prints.length !== this.lastPrintCount) {
        const prev = this.tape.prints[this.tape.prints.length - 2];
        if (prev) this.flow.onPrint(prev, this.largeTh);
        this.lastPrintCount = this.tape.prints.length;
        if (this.stats.trades % 200 === 0) this.largeTh = this.tape.sizePercentile(this.flow.opts.largeTradePct);
      }
      this.flow.onTrade(t.ts, t.price, this.inst.tickSize);
      if (this.book.ready) this.flow.onTradeAtLevel(t.ts, pi, t.price, t.size, t.side, this.book);
    }
    this.version++;
    this.emit('trade', t);
    if (!opts.historical) for (const h of sessionHooks.trade) h(this, t);
  }

  /** best bid and ask from the venue's ticker stream */
  ingestQuote(q: { ts: number; bid: number; ask: number }) {
    this.quotes.source = 'ticker';
    if (!this.quotes.push(q.ts, q.bid, q.ask)) return;
    if (this.kind === 'replay') this.replayClock = Math.max(this.replayClock, q.ts);
    this.recorder?.push({ k: 'q', d: q });
  }

  private quoteFromBook(ts: number) {
    // ticker quotes are newer and finer; the book stands in while there are none
    if ((this.quotes.source === 'ticker' && ts - this.quotes.seen < 3000) || !this.book.ready || isAggregate(this.id)) return;
    const b = this.book.bestBid,
      a = this.book.bestAsk;
    if (isFinite(b) && isFinite(a) && a > b) this.quotes.push(ts, this.book.toPrice(b), this.book.toPrice(a));
  }

  ingestSnapshot(s: DepthSnapshot) {
    if (this.kind === 'replay') this.replayClock = Math.max(this.replayClock, s.ts);
    this.recorder?.push({ k: 's', d: s });
    const changes: LevelChange[] = [];
    this.book.loadSnapshot(s, (c) => {
      this.dom.onLevel(c, s.ts);
      changes.push(c);
    });
    this.emit('levels', { ts: s.ts, changes, snapshot: true });
    this.dom.onInside(this.book.bestBid, this.book.bestAsk);
    if (!this.store.length && this.book.ready) this.configureHeat(this.book.mid());
    this.bookVersion++;
    this.version++;
    this.emit('book', this.bookVersion);
  }

  ingestDiff(d: DepthDiff) {
    if (this.kind === 'replay') this.replayClock = Math.max(this.replayClock, d.ts);
    this.recorder?.push({ k: 'd', d });
    if (!this.book.ready) return;
    const changes: LevelChange[] = [];
    this.book.apply(d, (c) => {
      const executed = this.dom.onLevel(c, d.ts);
      this.flow.onLevel(c, d.ts, this.book, executed);
      changes.push(c);
    });
    if (changes.length) this.emit('levels', { ts: d.ts, changes, snapshot: false });
    this.dom.onInside(this.book.bestBid, this.book.bestAsk);
    this.quoteFromBook(d.ts);
    this.stats.diffs++;
    if (this.stats.diffs % 500 === 0) this.book.prune(0.08);
    this.heat.maybeSample(this.book, d.ts, this.kind === 'replay' ? 'replay' : 'live');
    this.bookVersion++;
    this.version++;
    this.emit('book', this.bookVersion);
  }

  ingest(e: RecEvent) {
    if (e.k === 't') this.ingestTrade(e.d);
    else if (e.k === 's') this.ingestSnapshot(e.d);
    else if (e.k === 'q') this.ingestQuote(e.d);
    else this.ingestDiff(e.d);
  }

  /** periodic housekeeping: rolling windows + heatmap sampling when the book is quiet */
  tick() {
    const now = this.now();
    this.dom.expire(now);
    if (this.kind === 'live') this.heat.maybeSample(this.book, now, 'live');
  }

  // ───────────────────────────── live ─────────────────────────────

  startLive(backfillMinutes = 20) {
    this.backfill.state = backfillMinutes > 0 ? 'idle' : 'off';
    this.feed = createFeed(this.inst, {
      onTrade: (t) => {
        // live data flows immediately; the backfill is merged in front when it completes
        if (!this.firstLive && backfillMinutes > 0) {
          this.firstLive = t;
          if (this.feed?.backfill) this.runBackfill(t, t.ts - backfillMinutes * 60_000);
          else this.backfill.state = 'off';
        }
        this.ingestTrade(t);
      },
      onMakerFill: (f) => this.flow.observe(f),
      onTape: (t) => {
        this.tapes.push(t);
        if (this.tapes.length > 20_000) this.tapes.splice(0, 5_000);
        for (const h of sessionHooks.tape) h(this, t);
      },
      onMbo: (m) => {
        this.mbo = m;
        this.version++;
        this.emit('mbo', m);
      },
      onQuote: (q) => this.ingestQuote(q),
      onSnapshot: (s) => this.ingestSnapshot(s),
      onDiff: (d) => this.ingestDiff(d),
      onMark: (m) => {
        this.mark = m;
        this.emit('mark', m);
        for (const h of sessionHooks.mark) h(this, m);
      },
      onLiquidation: (l) => {
        this.liqs.push(l);
        if (this.liqs.length > 2000) this.liqs.shift();
        this.emit('liq', l);
      },
      onStatus: (s) => {
        this.status = s;
        this.emit('status', s);
      },
    });
    this.feed.start();
    this.heatTimer = every(() => this.tick(), 250);
  }

  /**
   * Fetch trades that happened before the first live trade and merge them in
   * FRONT of the live data: the trade store is rebuilt in time order and the
   * order-independent aggregates (session volume at price, tape history,
   * VWAP) are extended. Panels rebuild on the 'reset' event.
   */
  private async runBackfill(first: Trade & { id?: number | string }, since: number) {
    this.backfill.state = 'running';
    const key = `${this.id}:backfill`;
    provenance.register({ key, source: 'REST historical trades (venue-specific pagination)', exchange: this.inst.exchange, instrument: this.inst.symbol, dataType: 'Trades backfill', kind: 'historical', tsPrecision: 'ms', updateFrequency: 'once at start', coverage: `${Math.round((Date.now() - since) / 60000)} min before connect`, limitations: ['no order-book history exists for this window — heatmap/DOM depth start at connect'], status: 'connecting' });
    try {
      const hist = await this.feed!.backfill!(first, since, (n, oldest) => {
        this.backfill.count = n;
        this.backfill.oldest = oldest;
        this.version++;
      });
      if (hist.length) {
        const live = this.store;
        const merged = new TradeStore(live.capacity);
        for (const t of hist) merged.push(t);
        live.forEach((ts, price, size, side) => merged.push({ ts, price, size, side: side > 0 ? 'buy' : 'sell' }));
        this.store = merged;
        // session volume at price (order-independent sums)
        for (const t of hist) {
          const pi = this.book.toPi(t.price);
          const m = t.side === 'buy' ? this.dom.volAsk : this.dom.volBid;
          m.set(pi, (m.get(pi) ?? 0) + t.size);
          if (pi > this.dom.sessionHigh) this.dom.sessionHigh = pi;
          if (pi < this.dom.sessionLow) this.dom.sessionLow = pi;
        }
        // tape history: reconstruct the backfill separately and prepend
        const tmp = new TapeEngine({ reconstruct: true, windowMs: 0, capacity: this.tape.opts.capacity });
        for (const t of hist) tmp.onTrade(t.ts, t.price, t.size, t.side);
        tmp.flush();
        this.tape.prints = [...tmp.prints, ...this.tape.prints].slice(-this.tape.opts.capacity);
        this.lastPrintCount = this.tape.prints.length;
        // day VWAP recomputed in time order
        this.dayVwap.reset();
        this.vwapDay = -1;
        this.store.forEach((ts, price, size) => {
          const day = Math.floor(ts / 86400000);
          if (day !== this.vwapDay) {
            this.vwapDay = day;
            this.dayVwap.reset();
          }
          this.dayVwap.add(price, size);
        });
      }
      this.backfill.state = 'done';
      this.backfill.count = hist.length;
      if (hist.length) {
        // say what was really covered: request limits can end the download early
        this.backfill.oldest = hist[0].ts;
        const got = (first.ts - hist[0].ts) / 60_000,
          want = (first.ts - since) / 60_000;
        if (got < want - 1) provenance.register({ ...provenance.get(key)!, coverage: `${got.toFixed(1)} of ${Math.round(want)} min before connect (venue limits)` });
      }
      provenance.status(key, 'ok');
    } catch (e: any) {
      this.backfill.state = 'error';
      this.backfill.error = String(e?.message ?? e);
      provenance.status(key, 'down');
    }
    this.version++;
    this.emit('reset', undefined);
  }

  startRecording() {
    if (this.recorder) return this.recorder;
    this.recorder = new Recorder(this.id, this.inst.tickSize);
    // seed with current book so the recording is self-contained
    if (this.book.ready) {
      const snap: DepthSnapshot = { ts: Date.now(), bids: [...this.book.bids].map(([pi, q]) => [this.book.toPrice(pi), q]), asks: [...this.book.asks].map(([pi, q]) => [this.book.toPrice(pi), q]) };
      this.recorder.push({ k: 's', d: snap });
    }
    this.version++;
    return this.recorder;
  }

  async stopRecording() {
    const r = this.recorder;
    this.recorder = null;
    await r?.stop();
    this.version++;
    return r?.meta;
  }

  /** wipe derived state (used by replay seek) */
  resetState() {
    this.tapes = [];
    this.store.clear();
    this.book.reset();
    this.dom.reset();
    this.tape.clear();
    this.heat.clear();
    this.flow.reset();
    this.quotes.clear();
    this.dayVwap.reset();
    this.vwapDay = -1;
    this.lastPrintCount = 0;
    this.largeTh = Infinity;
    this.stats = { trades: 0, diffs: 0, startedAt: this.stats.startedAt };
    this.replayClock = 0;
    this.version++;
    this.emit('reset', undefined);
  }

  dispose() {
    this.feed?.stop();
    this.heatTimer?.();
    this.recorder?.stop();
    this.clear();
  }
}

// ───────────────────────────── manager ─────────────────────────────

class SessionManager {
  private sessions = new Map<string, MarketSession>();
  private pending = new Map<string, Promise<MarketSession>>();
  backfillMinutes = 20;
  version = 0;

  async acquire(id: string): Promise<MarketSession> {
    const s = this.sessions.get(id);
    if (s) {
      s.refs++;
      return s;
    }
    let p = this.pending.get(id);
    if (!p) {
      p = (async () => {
        const inst = await getInstrument(id);
        const ses = new MarketSession(inst, 'live');
        ses.startLive(this.backfillMinutes);
        this.sessions.set(id, ses);
        this.version++;
        return ses;
      })();
      this.pending.set(id, p);
      p.finally(() => this.pending.delete(id));
    }
    const ses = await p;
    ses.refs++;
    return ses;
  }

  /** register an externally created (replay) session */
  put(s: MarketSession) {
    this.sessions.get(s.id)?.dispose();
    this.sessions.set(s.id, s);
    this.version++;
  }

  get(id: string) {
    return this.sessions.get(id);
  }

  release(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.refs--;
    // keep sessions alive for 30 s after last panel closes (layout changes re-acquire)
    if (s.refs <= 0)
      setTimeout(() => {
        if (s.refs <= 0 && this.sessions.get(id) === s && !s.recorder) {
          s.dispose();
          this.sessions.delete(id);
          this.version++;
        }
      }, 30_000);
  }

  all() {
    return [...this.sessions.values()];
  }
}

/** one manager for all windows: pop-outs reuse the main window's (see core/shared.ts) */
export const sessions = shared('sessions', () => new SessionManager()).value;

setAggregateDeps({ acquire: (id) => sessions.acquire(id), release: (id) => sessions.release(id) });
