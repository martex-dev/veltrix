/**
 * Veltrix Multibook — aggregated cross-venue order book and trade stream
 * (Bookmap Multibook analogue) built from the Binance USD-M, Bybit and OKX USDT perpetuals.
 *
 * Book: each venue's L2 levels are mapped into common price buckets of the
 * coarsest venue tick (bids floored, asks ceiled — never improving a price),
 * summed in base units, and pushed to the aggregate session as batched diffs
 * every 100 ms. The aggregate book can legitimately cross (venue basis,
 * perp vs spot, USD vs USDT) and is therefore not auto-uncrossed.
 * Trades: merged in arrival order, tagged with venue; timestamps are clamped
 * monotonic for the time-ordered store (max clamp recorded in provenance).
 */
import type { Instrument, LevelUpdate, Trade } from '../core/types';
import { registerFeed, type FeedHandlers, type MarketFeed } from './feeds';
import { provenance } from './provenance';
import { aggComponents } from './instruments';
import type { MarketSession } from './session';

type Side = Map<number, number>;

export class AggregateFeed implements MarketFeed {
  keys;
  private comps: MarketSession[] = [];
  private offs: (() => void)[] = [];
  private venueB = new Map<string, Side>();
  private venueA = new Map<string, Side>();
  private totB: Side = new Map();
  private totA: Side = new Map();
  private dirtyB = new Set<number>();
  private dirtyA = new Set<number>();
  private timer: any;
  private snapped = false;
  private lastTs = 0;
  maxClampMs = 0;
  stopped = false;
  constructor(public inst: Instrument, private h: FeedHandlers, private acquire: (id: string) => Promise<MarketSession>, private release: (id: string) => void) {
    const base = inst.symbol;
    this.keys = { trades: `${inst.id}:trades`, depth: `${inst.id}:depth` };
    provenance.register({ key: this.keys.trades, source: 'Merged venue trade streams', exchange: 'Multibook', instrument: base, dataType: 'Trades (all venues)', kind: 'calculated', tsPrecision: 'ms', updateFrequency: 'real-time', coverage: 'from connect', limitations: ['merged in arrival order; timestamps clamped monotonic across venues', 'tape reconstruction disabled (prints from different venues are never merged)', 'USDT perpetuals only (spot venues would cross the book by the spot/perp basis)'] });
    provenance.register({ key: this.keys.depth, source: 'Sum of venue L2 books', exchange: 'Multibook', instrument: base, dataType: 'Aggregated L2 book', kind: 'calculated', tsPrecision: 'ms', updateFrequency: '100 ms batches', coverage: 'live only', limitations: ['bucketed to the coarsest venue tick (bids floored, asks ceiled)', 'venue books may briefly cross (latency/arbitrage) — not cleaned'] });
  }
  get id() {
    return this.inst.id;
  }
  get socket() {
    return this.comps[0]?.feed?.socket ?? null;
  }
  get venues() {
    return this.comps.map((c) => c.id);
  }

  private bucket(price: number, side: 1 | -1) {
    const t = this.inst.tickSize;
    const x = price / t;
    return side > 0 ? Math.floor(x + 1e-9) : Math.ceil(x - 1e-9);
  }

  private applyVenue(venue: string, side: 1 | -1, bucket: number, delta: number) {
    if (!delta) return;
    const vm = (side > 0 ? this.venueB : this.venueA).get(venue)!;
    const tot = side > 0 ? this.totB : this.totA;
    const v = (vm.get(bucket) ?? 0) + delta;
    if (v <= 1e-12) vm.delete(bucket);
    else vm.set(bucket, v);
    const t = (tot.get(bucket) ?? 0) + delta;
    if (t <= 1e-12) tot.delete(bucket);
    else tot.set(bucket, t);
    (side > 0 ? this.dirtyB : this.dirtyA).add(bucket);
  }

  /** replace a venue's whole contribution from its current book */
  private rebaseVenue(s: MarketSession) {
    const v = s.id;
    for (const [side, src] of [
      [1, s.book.bids],
      [-1, s.book.asks],
    ] as const) {
      const old = (side > 0 ? this.venueB : this.venueA).get(v)!;
      const nb = new Map<number, number>();
      for (const [pi, q] of src) {
        const b = this.bucket(pi * s.inst.tickSize, side);
        nb.set(b, (nb.get(b) ?? 0) + q);
      }
      const keys = new Set([...old.keys(), ...nb.keys()]);
      for (const k of keys) this.applyVenue(v, side, k, (nb.get(k) ?? 0) - (old.get(k) ?? 0));
    }
  }

  async start() {
    this.stopped = false;
    const ids = aggComponents(this.inst.symbol);
    const got = await Promise.allSettled(ids.map((id) => this.acquire(id)));
    if (this.stopped) {
      got.forEach((g, i) => g.status === 'fulfilled' && this.release(ids[i]));
      return;
    }
    got.forEach((g) => g.status === 'fulfilled' && this.comps.push(g.value));
    const missing = ids.filter((_, i) => got[i].status !== 'fulfilled');
    if (missing.length) provenance.register({ ...provenance.get(this.keys.depth)!, limitations: [...provenance.get(this.keys.depth)!.limitations, `unavailable venues: ${missing.join(', ')}`] });
    for (const s of this.comps) {
      this.venueB.set(s.id, new Map());
      this.venueA.set(s.id, new Map());
      if (s.book.ready) this.rebaseVenue(s);
      this.offs.push(
        s.on('levels', (e) => {
          if (e.snapshot) {
            this.rebaseVenue(s);
            return;
          }
          for (const c of e.changes) this.applyVenue(s.id, c.side, this.bucket(c.pi * s.inst.tickSize, c.side), c.next - c.prev);
        }),
        s.on('trade', (t) => {
          let ts = t.ts;
          if (ts < this.lastTs) {
            this.maxClampMs = Math.max(this.maxClampMs, this.lastTs - ts);
            ts = this.lastTs;
          }
          this.lastTs = ts;
          provenance.tick(this.keys.trades);
          this.h.onTrade({ ...t, ts, venue: s.id.split(':')[0] });
        }),
      );
    }
    this.timer = setInterval(() => this.flush(), 100);
  }

  private flush() {
    if (!this.totB.size && !this.totA.size) return;
    const t = this.inst.tickSize;
    const px = (b: number) => +(b * t).toFixed(10);
    const now = Math.max(this.lastTs, Date.now());
    if (!this.snapped) {
      this.snapped = true;
      this.h.onSnapshot({ ts: now, bids: [...this.totB].map(([b, q]) => [px(b), q]), asks: [...this.totA].map(([b, q]) => [px(b), q]) });
      this.dirtyB.clear();
      this.dirtyA.clear();
      provenance.status(this.keys.depth, 'ok');
      return;
    }
    if (!this.dirtyB.size && !this.dirtyA.size) return;
    const bids: LevelUpdate[] = [...this.dirtyB].map((b) => [px(b), this.totB.get(b) ?? 0]);
    const asks: LevelUpdate[] = [...this.dirtyA].map((b) => [px(b), this.totA.get(b) ?? 0]);
    this.dirtyB.clear();
    this.dirtyA.clear();
    provenance.tick(this.keys.depth);
    this.h.onDiff({ ts: now, bids, asks });
  }

  /** per-venue share of resting size within ±frac of mid — for the venue breakdown */
  venueShare(frac = 0.005) {
    const out: { venue: string; bid: number; ask: number }[] = [];
    for (const s of this.comps) {
      if (!s.book.ready) continue;
      const mid = s.book.mid();
      let bid = 0,
        ask = 0;
      for (const [pi, q] of s.book.bids) if (pi * s.inst.tickSize >= mid * (1 - frac)) bid += q;
      for (const [pi, q] of s.book.asks) if (pi * s.inst.tickSize <= mid * (1 + frac)) ask += q;
      out.push({ venue: s.id, bid, ask });
    }
    return out;
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.offs.forEach((f) => f());
    this.offs = [];
    for (const s of this.comps) this.release(s.id);
    this.comps = [];
  }
}

let deps: { acquire: (id: string) => Promise<MarketSession>; release: (id: string) => void } | null = null;
/** session.ts injects the session manager to avoid an import cycle */
export function setAggregateDeps(d: typeof deps) {
  deps = d;
}

registerFeed('AGG', (inst, h) => new AggregateFeed(inst, h, (id) => deps!.acquire(id), (id) => deps!.release(id)));

export type { Trade };
