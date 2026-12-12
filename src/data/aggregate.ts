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
import { every, type Cancel } from '../core/clock';
import type { Instrument, LevelUpdate, Trade } from '../core/types';
import { registerFeed, type FeedHandlers, type MarketFeed } from './feeds';
import { provenance } from './provenance';
import { aggComponents, spotAggComponents } from './instruments';
import { getJSON } from './ws';
import type { MarketSession } from './session';

type Side = Map<number, number>;

/**
 * Resting size per venue within ± `frac` of each venue's mid. Venues publish very different depth
 * (200 levels of a 0.1 tick are a few hundredths of a percent, 1,000 a few tenths), so `frac` is the
 * widest distance that EVERY venue's book covers on both sides, at most `maxFrac`: anything wider
 * would compare a full book with a cut-off one.
 */
export function venueShare(comps: Pick<MarketSession, 'id' | 'book' | 'inst'>[], maxFrac: number): { frac: number; rows: { venue: string; bid: number; ask: number }[] } {
  const ready = comps.filter((s) => s.book.ready);
  let frac = maxFrac;
  for (const s of ready) {
    const mid = s.book.mid();
    let lo = Infinity,
      hi = -Infinity;
    for (const pi of s.book.bids.keys()) if (pi < lo) lo = pi;
    for (const pi of s.book.asks.keys()) if (pi > hi) hi = pi;
    frac = Math.min(frac, Math.max(0, 1 - (lo * s.inst.tickSize) / mid), Math.max(0, (hi * s.inst.tickSize) / mid - 1));
  }
  const e = 1e-12;
  const rows = ready.map((s) => {
    const mid = s.book.mid();
    let bid = 0,
      ask = 0;
    for (const [pi, q] of s.book.bids) if (pi * s.inst.tickSize >= mid * (1 - frac - e)) bid += q;
    for (const [pi, q] of s.book.asks) if (pi * s.inst.tickSize <= mid * (1 + frac + e)) ask += q;
    return { venue: s.id, bid, ask };
  });
  return { frac, rows };
}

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
  private timer: Cancel | null = null;
  private snapped = false;
  private lastTs = 0;
  maxClampMs = 0;
  stopped = false;
  /** spot composite: USDT→USD conversion from a quoted rate (Coinbase USDT-USD mid) */
  readonly spot: boolean;
  fx = { rate: NaN, ts: 0, source: 'Coinbase USDT-USD mid (REST ticker, 15 s poll)', min: Infinity, max: -Infinity };
  private fxTimer: Cancel | null = null;
  constructor(public inst: Instrument, private h: FeedHandlers, private acquire: (id: string) => Promise<MarketSession>, private release: (id: string) => void) {
    const base = inst.symbol;
    this.spot = inst.id.startsWith('AGGS:');
    this.keys = { trades: `${inst.id}:trades`, depth: `${inst.id}:depth` };
    const scope = this.spot ? 'Binance spot (USDT, converted to USD) + Coinbase spot (USD)' : 'USDT perpetuals only (spot venues would cross the book by the spot/perp basis)';
    provenance.register({ key: this.keys.trades, source: 'Merged venue trade streams', exchange: this.spot ? 'Spot Multibook' : 'Multibook', instrument: base, dataType: 'Trades (all venues)', kind: 'calculated', tsPrecision: 'ms', updateFrequency: 'real-time', coverage: 'from connect', limitations: ['merged in arrival order; timestamps clamped monotonic across venues', 'tape reconstruction disabled (prints from different venues are never merged)', scope] });
    provenance.register({ key: this.keys.depth, source: 'Sum of venue L2 books', exchange: this.spot ? 'Spot Multibook' : 'Multibook', instrument: base, dataType: 'Aggregated L2 book', kind: 'calculated', tsPrecision: 'ms', updateFrequency: '100 ms batches', coverage: 'live only', limitations: ['bucketed to the coarsest venue tick (bids floored, asks ceiled)', 'venue books may briefly cross (latency/arbitrage) — not cleaned', ...(this.spot ? ['Coinbase level2_batch is top-50 levels only: the deep book is Binance-dominated'] : [])] });
    if (this.spot)
      provenance.register({ key: `${inst.id}:fx`, source: 'Coinbase Exchange REST /products/USDT-USD/ticker', exchange: 'Coinbase', instrument: 'USDT-USD', dataType: 'FX rate used to convert USDT prices to USD', kind: 'live', tsPrecision: 's', updateFrequency: '15 s poll', coverage: 'current', limitations: ['USDT legs are re-bucketed when the rate changes; a rate move shifts every converted level at once', 'mid of the Coinbase USDT-USD book, not an index; fees and transfer costs between venues ignored'] });
  }

  /** price multiplier for a component session (USDT → USD on the spot composite) */
  private factor(s: MarketSession) {
    return this.spot && s.inst.quote === 'USDT' ? this.fx.rate : 1;
  }

  /** set the conversion rate (exposed for tests); re-buckets the USDT legs when it changes */
  setFx(r: number, ts = Date.now()) {
    const changed = r !== this.fx.rate;
    this.fx = { ...this.fx, rate: r, ts, min: Math.min(this.fx.min, r), max: Math.max(this.fx.max, r) };
    if (changed) for (const s of this.comps) if (s.inst.quote === 'USDT' && s.book.ready) this.rebaseVenue(s);
  }

  private async pollFx() {
    try {
      const j = await getJSON<any>('https://api.exchange.coinbase.com/products/USDT-USD/ticker', { timeoutMs: 8000, retries: 1 });
      const r = (+j.bid + +j.ask) / 2;
      if (!(r > 0.5 && r < 1.5)) throw new Error(`implausible USDT-USD rate ${r}`);
      this.setFx(r);
      provenance.tick(`${this.inst.id}:fx`);
      provenance.status(`${this.inst.id}:fx`, 'ok');
    } catch {
      provenance.status(`${this.inst.id}:fx`, 'degraded');
    }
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
      const f = this.factor(s);
      for (const [pi, q] of src) {
        const b = this.bucket(pi * s.inst.tickSize * f, side);
        nb.set(b, (nb.get(b) ?? 0) + q);
      }
      const keys = new Set([...old.keys(), ...nb.keys()]);
      for (const k of keys) this.applyVenue(v, side, k, (nb.get(k) ?? 0) - (old.get(k) ?? 0));
    }
  }

  async start() {
    this.stopped = false;
    if (this.spot && !(this.fx.rate > 0)) {
      // nothing is published until the conversion rate is known
      for (let k = 0; k < 3 && !(this.fx.rate > 0) && !this.stopped; k++) await this.pollFx();
      if (!(this.fx.rate > 0)) {
        this.h.onStatus?.('down');
        provenance.status(this.keys.depth, 'down'); // USDT-USD rate unavailable: spot composite not started
        return;
      }
    }
    if (this.spot) this.fxTimer = every(() => this.pollFx(), 15_000);
    const ids = (this.spot ? spotAggComponents : aggComponents)(this.inst.symbol);
    const got = await Promise.allSettled(ids.map((id) => this.acquire(id)));
    if (this.stopped) {
      got.forEach((g, i) => g.status === 'fulfilled' && g.value && this.release(ids[i]));
      return;
    }
    // a venue that does not list the asset (or answers with nothing) is left out, the others still make the book
    const ok = (g: PromiseSettledResult<MarketSession>) => g.status === 'fulfilled' && !!g.value;
    got.forEach((g) => ok(g) && this.comps.push((g as PromiseFulfilledResult<MarketSession>).value));
    const missing = ids.filter((_, i) => !ok(got[i]));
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
          const f = this.factor(s);
          for (const c of e.changes) this.applyVenue(s.id, c.side, this.bucket(c.pi * s.inst.tickSize * f, c.side), c.next - c.prev);
        }),
        s.on('trade', (t) => {
          let ts = t.ts;
          if (ts < this.lastTs) {
            this.maxClampMs = Math.max(this.maxClampMs, this.lastTs - ts);
            ts = this.lastTs;
          }
          this.lastTs = ts;
          provenance.tick(this.keys.trades);
          const f = this.factor(s);
          const price = f === 1 ? t.price : +(Math.round((t.price * f) / this.inst.tickSize) * this.inst.tickSize).toFixed(10);
          this.h.onTrade({ ...t, ts, price, venue: s.id.split(':')[0] });
        }),
      );
    }
    this.timer = every(() => this.flush(), 100);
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

  /**
   * Spot composite: residual basis between the converted USDT leg and the USD leg, in bps
   * (converted Binance mid ÷ Coinbase mid − 1). Non-zero = the venues' implied USDT-USD rate
   * differs from the quoted one, which is why the composite book may cross by a few dollars.
   */
  basisBps(): number {
    if (!this.spot) return NaN;
    const usdt = this.comps.find((c) => c.inst.quote === 'USDT' && c.book.ready);
    const usd = this.comps.find((c) => c.inst.quote !== 'USDT' && c.book.ready);
    if (!usdt || !usd) return NaN;
    return ((usdt.book.mid() * this.fx.rate) / usd.book.mid() - 1) * 1e4;
  }

  /** per-venue resting size near the mid — for the venue breakdown */
  venueShare(maxFrac = 0.005) {
    return venueShare(this.comps, maxFrac);
  }

  stop() {
    this.stopped = true;
    this.timer?.();
    this.fxTimer?.();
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
registerFeed('AGGS', (inst, h) => new AggregateFeed(inst, h, (id) => deps!.acquire(id), (id) => deps!.release(id)));

export type { Trade };
