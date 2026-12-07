/**
 * Time & Sales / tape-reading engine.
 *
 * Reconstructed tape (Jigsaw): exchanges split one aggressive order into many
 * fills against resting orders. On crypto venues all fills of one taker order
 * share the SAME matching timestamp and aggressor side, so we merge
 * consecutive prints with identical side whose timestamps differ by <= windowMs
 * (default 0 = exact same ms). The merged print keeps VWAP, total size, price
 * range and level count. This is a defensible reconstruction but NOT exchange
 * order ids — labelled `reconstructed` in provenance.
 */
import { quickselect } from './heatRaster';
import type { Side } from '../core/types';

export interface Print {
  ts: number;
  price: number; // VWAP for reconstructed prints
  size: number;
  side: Side;
  fills: number;
  pLo: number;
  pHi: number;
  /** number of distinct price levels swept */
  levels: number;
  notional: number;
  venue?: string;
}

export interface TapeOptions {
  reconstruct: boolean;
  windowMs: number;
  capacity: number;
}

/** times and signed sizes (buy > 0) of recent trades, in typed arrays: up to 200,000, dropping the older half when full */
class TapeEvents {
  n = 0;
  ts = new Float64Array(1024);
  q = new Float64Array(1024);
  push(ts: number, q: number) {
    if (this.n === this.ts.length) {
      if (this.n >= 200_000) {
        this.ts.copyWithin(0, 100_000);
        this.q.copyWithin(0, 100_000);
        this.n -= 100_000;
      } else {
        const len = Math.min(200_000, this.n * 2);
        const a = new Float64Array(len),
          b = new Float64Array(len);
        a.set(this.ts);
        b.set(this.q);
        this.ts = a;
        this.q = b;
      }
    }
    this.ts[this.n] = ts;
    this.q[this.n++] = q;
  }
}

export class TapeEngine {
  opts: TapeOptions;
  prints: Print[] = [];
  private open: (Print & { _pv: number; _last: number; _px: Set<number> }) | null = null;
  version = 0;
  /** for pace-of-tape */
  private events = new TapeEvents();
  /** trade-size distribution for automatic large-trade threshold */
  private sizes: number[] = [];

  constructor(o: Partial<TapeOptions> = {}) {
    this.opts = { reconstruct: true, windowMs: 0, capacity: 5000, ...o };
  }

  clear() {
    this.prints = [];
    this.open = null;
    this.events = new TapeEvents();
    this.sizes = [];
    this.version++;
  }

  onTrade(ts: number, price: number, size: number, side: Side, venue?: string) {
    const sd = side === 'buy' ? 1 : -1;
    this.events.push(ts, size * sd);
    if (!this.opts.reconstruct) {
      this.pushPrint({ ts, price, size, side, fills: 1, pLo: price, pHi: price, levels: 1, notional: price * size, venue });
      return;
    }
    const o = this.open;
    if (o && o.side === side && o.venue === venue && ts - o._last <= this.opts.windowMs) {
      o.size += size;
      o._pv += price * size;
      o.price = o._pv / o.size;
      o.fills++;
      o.pLo = Math.min(o.pLo, price);
      o.pHi = Math.max(o.pHi, price);
      o._px.add(price);
      o.levels = o._px.size;
      o.notional = o._pv;
      o._last = ts;
      this.version++;
      return;
    }
    this.flush();
    this.open = { ts, price, size, side, fills: 1, pLo: price, pHi: price, levels: 1, notional: price * size, venue, _pv: price * size, _last: ts, _px: new Set([price]) };
    this.pushPrint(this.open);
  }

  /** finalize the open reconstructed print (it is already in `prints`, updated in place) */
  flush() {
    if (this.open) {
      this.sizes.push(this.open.size);
      if (this.sizes.length > 20000) this.sizes.splice(0, 10000);
    }
    this.open = null;
  }

  private pushPrint(p: Print) {
    this.prints.push(p);
    if (!this.opts.reconstruct) {
      this.sizes.push(p.size);
      if (this.sizes.length > 20000) this.sizes.splice(0, 10000);
    }
    if (this.prints.length > this.opts.capacity) this.prints.splice(0, this.prints.length - this.opts.capacity);
    this.version++;
  }

  /** size at the given percentile of recent (reconstructed) print sizes */
  sizePercentile(p: number) {
    if (!this.sizes.length) return Infinity;
    const n = this.sizes.length;
    return quickselect(Float64Array.from(this.sizes), n, Math.min(n - 1, Math.floor(p * n)));
  }

  /**
   * Pace of tape (Jigsaw Smart Gauge): trades/sec over `lookbackMs` compared
   * with the distribution of the same metric over `avgMs`. Returns current
   * rate, average rate, percentile in [0,1], and market balance (buy-sell)/(buy+sell)
   * volume over the lookback.
   */
  pace(now: number, lookbackMs = 20_000, avgMs = 20 * 60_000) {
    const ev = this.events;
    let cnt = 0,
      buy = 0,
      sell = 0;
    for (let i = ev.n - 1; i >= 0 && ev.ts[i] >= now - lookbackMs; i--) {
      cnt++;
      if (ev.q[i] > 0) buy += ev.q[i];
      else sell -= ev.q[i];
    }
    const rate = cnt / (lookbackMs / 1000);
    // bucket the averaging window into lookback-sized buckets
    const nb = Math.max(1, Math.floor(avgMs / lookbackMs));
    const buckets = new Array(nb).fill(0);
    const startT = now - avgMs;
    // events are in time order: count each bucket from its edges instead of walking every event
    const at = (t: number) => {
      let lo = 0,
        hi = ev.n;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (ev.ts[m] < t) lo = m + 1;
        else hi = m;
      }
      return lo;
    };
    for (let b = 0, a = at(startT); b < nb; b++) {
      const e = at(startT + (b + 1) * lookbackMs);
      buckets[b] = e - a;
      a = e;
    }
    const rates = buckets.map((c) => c / (lookbackMs / 1000));
    const filled = rates.filter((r) => r > 0);
    const avg = filled.length ? filled.reduce((a, b) => a + b, 0) / filled.length : rate;
    const below = filled.filter((r) => r <= rate).length;
    const pct = filled.length ? below / filled.length : 0.5;
    const peak = Math.max(rate, ...filled);
    const tot = buy + sell;
    return { rate, avg, pct, peak, balance: tot > 0 ? (buy - sell) / tot : 0, buy, sell };
  }
}

export interface SummaryRow {
  ts: number; // first trade of the row
  tsEnd: number;
  price: number;
  bought: number; // buy-aggressor volume
  sold: number; // sell-aggressor volume
  delta: number;
  cumDelta: number;
  /** +1 price moved up into this row, −1 down, 0 first row */
  dir: number;
  trades: number;
}

/**
 * Summary tape (Jigsaw): a new row starts whenever the traded price moves to a
 * different level; each row accumulates market buys/sells while price stays
 * there, with running (cumulative) delta. Rows are returned oldest → newest.
 */
export function summaryTape(trades: { ts: number; price: number; size: number; side: number }[]): SummaryRow[] {
  const rows: SummaryRow[] = [];
  let cum = 0;
  for (const t of trades) {
    let r = rows[rows.length - 1];
    if (!r || r.price !== t.price) {
      const dir = r ? Math.sign(t.price - r.price) : 0;
      r = { ts: t.ts, tsEnd: t.ts, price: t.price, bought: 0, sold: 0, delta: 0, cumDelta: cum, dir, trades: 0 };
      rows.push(r);
    }
    if (t.side > 0) r.bought += t.size;
    else r.sold += t.size;
    r.delta = r.bought - r.sold;
    cum += t.side > 0 ? t.size : -t.size;
    r.cumDelta = cum;
    r.tsEnd = t.ts;
    r.trades++;
  }
  return rows;
}

// ───────────────────────── Big Trades (MotiveWave) ─────────────────────────

export interface BigTrade {
  /** time of the first print in the aggregate */
  t: number;
  price: number;
  side: 1 | -1;
  size: number;
  prints: number;
  /** index into the tiers list (0 = smallest qualifying tier) */
  tier: number;
}

/**
 * MotiveWave "Big Trades": prints at the same price and with the same aggressor inside
 * `aggMs` (measured from the first print of the group) are merged into one trade; trades
 * below the smallest tier are dropped; each is tagged with the highest tier it reaches.
 * `tiers` must be ascending (up to five in MotiveWave; any number here).
 */
export function bigTrades(store: { lowerBound(t: number): number; length: number; idx(k: number): number; ts: ArrayLike<number>; price: ArrayLike<number>; size: ArrayLike<number>; side: ArrayLike<number> }, t0: number, t1: number, aggMs: number, tiers: number[]): BigTrade[] {
  const out: BigTrade[] = [];
  const tiersS = tiers.filter((x) => x > 0).sort((a, b) => a - b);
  if (!tiersS.length) return out;
  const open = new Map<string, BigTrade>();
  const flush = (b: BigTrade) => {
    if (b.size < tiersS[0]) return;
    let k = 0;
    while (k + 1 < tiersS.length && b.size >= tiersS[k + 1]) k++;
    b.tier = k;
    out.push(b);
  };
  for (let k = store.lowerBound(t0); k < store.length; k++) {
    const i = store.idx(k);
    const ts = store.ts[i];
    if (ts > t1) break;
    const side = store.side[i] > 0 ? 1 : -1;
    const key = `${store.price[i]}|${side}`;
    const cur = open.get(key);
    if (cur && ts - cur.t <= aggMs) {
      cur.size += store.size[i];
      cur.prints++;
      continue;
    }
    if (cur) flush(cur);
    open.set(key, { t: ts, price: store.price[i], side, size: store.size[i], prints: 1, tier: 0 });
    // close groups whose window has passed so `open` stays small
    if (open.size > 256) for (const [kk, b] of open) if (ts - b.t > aggMs) (flush(b), open.delete(kk));
  }
  for (const b of open.values()) flush(b);
  return out.sort((a, b) => a.t - b.t);
}
