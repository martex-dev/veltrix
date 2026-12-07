/**
 * Bookmap add-ons rebuilt from their knowledge-base descriptions (research/BOOKMAP_RESEARCH.md,
 * session 9): Absorption, Sweeps, Liquidity Tracker, and the Stops & Icebergs accumulation modes.
 *
 * Crypto feeds are market-by-price, so Bookmap's MBO-only parts (order-size filtering, exact
 * iceberg/stop identification) are replaced by Veltrix's labelled heuristics.
 */
import type { HeatmapHistory } from './heatmap';
import type { FlowEvent } from './orderflow';

interface StoreLike {
  lowerBound(t: number): number;
  length: number;
  idx(k: number): number;
  ts: ArrayLike<number>;
  price: ArrayLike<number>;
  size: ArrayLike<number>;
  side: ArrayLike<number>;
}

export interface TradeMark {
  /** time the window started (first trade) and the time the threshold was crossed */
  t0: number;
  t: number;
  side: 1 | -1;
  /** absorption: the price; sweeps: the VWAP of the swept range */
  price: number;
  lo: number;
  hi: number;
  vol: number;
  levels: number;
}

/**
 * Automatic threshold (Bookmap "Automatic mode"): `mult` × the standard deviation of traded
 * volume per window over the `lookbackMs` before `at`. Windows are fixed `windowMs` slices;
 * `perPrice` splits each slice by price (absorption) or not (sweeps). Returns NaN with < 5 samples.
 */
export function autoThreshold(store: StoreLike, at: number, lookbackMs: number, windowMs: number, mult: number, perPrice: boolean): number {
  const vols = new Map<string, number>();
  for (let k = store.lowerBound(at - lookbackMs); k < store.length; k++) {
    const i = store.idx(k);
    const ts = store.ts[i];
    if (ts > at) break;
    const key = `${Math.floor(ts / windowMs)}|${store.side[i] > 0 ? 1 : -1}${perPrice ? '|' + store.price[i] : ''}`;
    vols.set(key, (vols.get(key) ?? 0) + store.size[i]);
  }
  const v = [...vols.values()];
  if (v.length < 5) return NaN;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
  return mult * sd;
}

/**
 * Absorption: per price and per side, a mark when the volume traded at that price within
 * `windowMs` (from the first trade of the window) reaches `minSize`. One mark per window.
 */
export function absorptionMarks(store: StoreLike, t0: number, t1: number, windowMs: number, minSize: number): TradeMark[] {
  const out: TradeMark[] = [];
  if (!(minSize > 0)) return out;
  const open = new Map<string, { t0: number; vol: number; marked: boolean }>();
  for (let k = store.lowerBound(t0); k < store.length; k++) {
    const i = store.idx(k);
    const ts = store.ts[i];
    if (ts > t1) break;
    const side = store.side[i] > 0 ? 1 : -1;
    const price = store.price[i];
    const key = `${price}|${side}`;
    let w = open.get(key);
    if (!w || ts - w.t0 > windowMs) open.set(key, (w = { t0: ts, vol: 0, marked: false }));
    w.vol += store.size[i];
    if (!w.marked && w.vol >= minSize) {
      w.marked = true;
      out.push({ t0: w.t0, t: ts, side, price, lo: price, hi: price, vol: w.vol, levels: 1 });
    }
    if (open.size > 4096) for (const [kk, x] of open) if (ts - x.t0 > windowMs) open.delete(kk);
  }
  return out;
}

/**
 * Sweeps: per side, a mark when the volume traded across ALL prices within `windowMs` reaches
 * `minSize` AND trades occurred at ≥ `minLevels` distinct prices. One mark per window.
 */
export function sweepMarks(store: StoreLike, t0: number, t1: number, windowMs: number, minSize: number, minLevels: number): TradeMark[] {
  const out: TradeMark[] = [];
  if (!(minSize > 0)) return out;
  const w: Record<number, { t0: number; vol: number; pv: number; prices: Set<number>; lo: number; hi: number; marked: boolean } | null> = { 1: null, [-1]: null };
  for (let k = store.lowerBound(t0); k < store.length; k++) {
    const i = store.idx(k);
    const ts = store.ts[i];
    if (ts > t1) break;
    const side = store.side[i] > 0 ? 1 : -1;
    const price = store.price[i],
      sz = store.size[i];
    let x = w[side];
    if (!x || ts - x.t0 > windowMs) w[side] = x = { t0: ts, vol: 0, pv: 0, prices: new Set(), lo: price, hi: price, marked: false };
    x.vol += sz;
    x.pv += price * sz;
    x.prices.add(price);
    x.lo = Math.min(x.lo, price);
    x.hi = Math.max(x.hi, price);
    if (!x.marked && x.vol >= minSize && x.prices.size >= minLevels) {
      x.marked = true;
      out.push({ t0: x.t0, t: ts, side, price: x.pv / x.vol, lo: x.lo, hi: x.hi, vol: x.vol, levels: x.prices.size });
    }
  }
  return out;
}

/**
 * Liquidity Tracker: LT_side = Σ q · 2^(−d / halflife), d = distance from the best price of that
 * side in ticks (best price weight 1). `money` multiplies sizes by price; `average` divides by the
 * sum of weights of the non-empty levels. Computed for every recorded heatmap column (bucketed
 * to the heatmap's row size; ±3 % depth), thinned to `maxPoints`.
 */
export function liquidityTracker(h: HeatmapHistory, halflife: number, tick: number, opts: { money?: boolean; average?: boolean; maxPoints?: number } = {}) {
  const n = h.length;
  const every = Math.max(1, Math.ceil(n / (opts.maxPoints ?? 1500)));
  const bt = h.opts.bucketTicks;
  const t: number[] = [],
    bid: number[] = [],
    ask: number[] = [],
    imb: number[] = [];
  const hl = Math.max(1e-9, halflife);
  for (let i = (n - 1) % every; i < n; i += every) {
    const c = h.col(i);
    if (!isFinite(c.bestBid) || !isFinite(c.bestAsk)) continue;
    let b = 0,
      a = 0,
      wb = 0,
      wa = 0;
    for (let k = 0; k < c.rows.length; k++) {
      const piMid = c.rows[k] * bt + (bt - 1) / 2; // bucket centre in ticks
      if (c.bid[k] > 0) {
        const w = Math.pow(2, -Math.max(0, c.bestBid - piMid) / hl);
        b += w * c.bid[k] * (opts.money ? piMid * tick : 1);
        wb += w;
      }
      if (c.ask[k] > 0) {
        const w = Math.pow(2, -Math.max(0, piMid - c.bestAsk) / hl);
        a += w * c.ask[k] * (opts.money ? piMid * tick : 1);
        wa += w;
      }
    }
    if (opts.average) {
      b = wb ? b / wb : 0;
      a = wa ? a / wa : 0;
    }
    t.push(c.ts);
    bid.push(b);
    ask.push(a);
    imb.push(b + a > 0 ? (b - a) / (b + a) : 0);
  }
  return { t, bid, ask, imb };
}

export type AccumMode = 'sum' | 'exp' | 'reset' | 'sliding' | 'same-side';

/**
 * Bookmap Stops & Icebergs accumulation of signed volumes (buy +, sell −):
 *  sum — running sum; exp — sum decaying by half every T ms; reset — sum since the last
 *  T-aligned reset; sliding — sum of the last T ms; same-side — accumulates while the sign
 *  stays the same and restarts when it flips. Returns the value after each event.
 */
export function accumulate(ev: { t: number; v: number }[], mode: AccumMode, T: number): number[] {
  const out: number[] = [];
  let acc = 0,
    lastT = NaN,
    period = NaN;
  let start = 0;
  for (let k = 0; k < ev.length; k++) {
    const { t, v } = ev[k];
    if (mode === 'sum') acc += v;
    else if (mode === 'exp') {
      acc = (isFinite(lastT) ? acc * Math.pow(0.5, (t - lastT) / T) : 0) + v;
    } else if (mode === 'reset') {
      const p = Math.floor(t / T);
      if (p !== period) {
        period = p;
        acc = 0;
      }
      acc += v;
    } else if (mode === 'sliding') {
      acc += v;
      while (start < k && ev[start].t <= t - T) acc -= ev[start++].v;
    } else {
      if (acc !== 0 && Math.sign(v) !== Math.sign(acc)) acc = 0;
      acc += v;
    }
    lastT = t;
    out.push(acc);
  }
  return out;
}

/**
 * Stops & Icebergs inputs from Veltrix flow events (heuristics on MBP data):
 *  stops — 'stop-run' events, signed by the aggressor side, volume of the triggering sweep;
 *  icebergs — 'iceberg' events, signed by the AGGRESSORS trading into the hidden order
 *  (an iceberg on the ask absorbs buyers → +, as in Bookmap's table).
 */
export function stopsIcebergsSeries(events: FlowEvent[], minSize = 0) {
  const stops: { t: number; v: number }[] = [],
    ice: { t: number; v: number }[] = [];
  for (const e of events) {
    if (e.kind === 'stop-run') {
      const vol = e.vol ?? 0;
      if (vol >= minSize && vol > 0) stops.push({ t: e.ts, v: e.side === 'buy' ? vol : -vol });
    } else if (e.kind === 'iceberg' && e.size >= minSize) ice.push({ t: e.ts, v: e.side === 'ask' ? e.size : -e.size });
  }
  return { stops, ice };
}

// ───────────────────────── Liquidity Marker / Outside Liquidity (session 10) ─────────────────────────

export interface LiquidityChange {
  t: number;
  /** heatmap row (bucket index); price index = row × bucketTicks */
  row: number;
  /** size now − size `windowMs` earlier at that row (bid + ask) */
  change: number;
}

/**
 * Bookmap Liquidity Marker: rows whose resting size changed by ≥ `minChange` within `windowMs`
 * (default 5 s), compared column by column in the recorded heatmap. After a marker, the same row
 * is quiet for `windowMs` (one marker per change). Rows within `bboLevels` buckets of the best
 * bid/ask are skipped (HFT clutter). Only the `topN` largest |changes| are returned
 * (`minChange` 0 = "auto": just the top N).
 */
export function liquidityChanges(h: HeatmapHistory, t0: number, t1: number, o: { windowMs?: number; minChange?: number; topN?: number; bboLevels?: number; inc?: boolean; dec?: boolean; loRow?: number; hiRow?: number } = {}): LiquidityChange[] {
  const W = o.windowMs ?? 5000,
    minC = o.minChange ?? 0,
    bboL = o.bboLevels ?? 0;
  const inc = o.inc ?? true,
    dec = o.dec ?? true;
  const bt = h.opts.bucketTicks;
  const out: LiquidityChange[] = [];
  const quietUntil = new Map<number, number>();
  const colMap = (i: number) => {
    const c = h.col(i);
    const m = new Map<number, number>();
    for (let k = 0; k < c.rows.length; k++) m.set(c.rows[k], c.bid[k] + c.ask[k]);
    return m;
  };
  let i0 = Math.max(0, h.lowerBound(t0 - W));
  let j = i0,
    refMap: Map<number, number> | null = null,
    refIdx = -1;
  for (let i = Math.max(i0, h.lowerBound(t0)); i < h.length; i++) {
    if (h.tsAt(i) > t1) break;
    const c = h.col(i);
    // reference column: the latest one at least W older
    while (j + 1 < i && h.tsAt(j + 1) <= c.ts - W) j++;
    if (h.tsAt(j) > c.ts - W) continue;
    if (refIdx !== j) (refMap = colMap(j)), (refIdx = j);
    const bb = Math.floor(c.bestBid / bt),
      ba = Math.floor(c.bestAsk / bt);
    const seen = new Set<number>();
    const consider = (row: number, now: number) => {
      if (seen.has(row)) return;
      seen.add(row);
      if ((o.loRow !== undefined && row < o.loRow) || (o.hiRow !== undefined && row > o.hiRow)) return; // only the visible price range competes for the top N
      if (row > bb - bboL && row < ba + bboL) return;
      const ch = now - (refMap!.get(row) ?? 0);
      if ((ch > 0 && !inc) || (ch < 0 && !dec) || Math.abs(ch) < Math.max(minC, 1e-12)) return;
      if ((quietUntil.get(row) ?? -Infinity) > c.ts) return;
      quietUntil.set(row, c.ts + W);
      out.push({ t: c.ts, row, change: ch });
    };
    for (let k = 0; k < c.rows.length; k++) consider(c.rows[k], c.bid[k] + c.ask[k]);
    for (const [row] of refMap!) consider(row, 0); // levels that vanished entirely
  }
  const top = o.topN && o.topN > 0 ? [...out].sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, o.topN) : out;
  return top.sort((a, b) => a.t - b.t);
}

/** Bookmap "Max Liquidity Levels": the N largest resting levels (either side) with size ≥ minSize */
export function maxLiquidityLevels(levels: Iterable<[number, number]>, n: number, minSize = 0): [number, number][] {
  return [...levels]
    .filter(([, q]) => q >= minSize && q > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(0, n));
}

/**
 * Bookmap Outside Liquidity for one recorded column: resting ask size ABOVE `hiPi` and bid size
 * BELOW `loPi` (price indices of the visible range). `includeVisible` starts from the best price
 * instead; `maxLevels` limits the number of levels (buckets) counted per side; `halflife` (levels)
 * applies 2^(−distance/halflife) weights measured from where counting starts.
 */
export function outsideLiquidity(col: { rows: Int32Array; bid: Float32Array; ask: Float32Array; bestBid: number; bestAsk: number }, bucketTicks: number, loPi: number, hiPi: number, o: { includeVisible?: boolean; maxLevels?: number; halflife?: number } = {}) {
  const startAsk = o.includeVisible ? Math.floor(col.bestAsk / bucketTicks) : Math.floor(hiPi / bucketTicks) + 1;
  const startBid = o.includeVisible ? Math.floor(col.bestBid / bucketTicks) : Math.floor(loPi / bucketTicks) - 1;
  const asks: [number, number][] = [],
    bids: [number, number][] = [];
  for (let k = 0; k < col.rows.length; k++) {
    const r = col.rows[k];
    if (col.ask[k] > 0 && r >= startAsk) asks.push([r - startAsk, col.ask[k]]);
    if (col.bid[k] > 0 && r <= startBid) bids.push([startBid - r, col.bid[k]]);
  }
  const sum = (arr: [number, number][]) => {
    arr.sort((a, b) => a[0] - b[0]);
    let s = 0;
    const lim = o.maxLevels && o.maxLevels > 0 ? o.maxLevels : Infinity;
    for (const [d, q] of arr) {
      if (d >= lim) break;
      s += q * (o.halflife && o.halflife > 0 ? Math.pow(2, -d / o.halflife) : 1);
    }
    return s;
  };
  const ask = sum(asks),
    bid = sum(bids);
  return { ask, bid, diff: bid - ask };
}

// ───────────────────────── Trade Impact (session 11) ─────────────────────────

export type ImpactClass = 'fragmented' | 'concentrated' | 'large-survived' | 'large-consumed';

export interface Tape {
  t0: number;
  t1: number;
  side: 1 | -1; // aggressor
  volume: number;
  vwap: number;
  fills: number;
  /** distinct resting orders hit */
  makers: number;
  cls: ImpactClass;
  /** the largest known large resting order hit (size before the tape) and what is left of it */
  large?: { size: number; filled: number; remaining: number; age?: number };
}

/**
 * Bookmap Trade Impact on order-level data: all fills of one aggressive (taker) order form a
 * tape. A tape is classed by the resting (maker) orders it hit: a large order (known size ≥
 * `largeSize`) → consumed or survived; otherwise more than `fragN` makers → fragmented, else
 * concentrated. Tapes below `minVolume` are not reported. Feed fills in arrival order; a new
 * taker id (or `flush`) closes the current tape.
 */
export class TradeImpactTracker {
  private cur: { taker: string; t0: number; t1: number; side: 1 | -1; vol: number; pv: number; fills: number; makers: Set<string>; large?: Tape['large'] } | null = null;
  constructor(
    public minVolume: number,
    public largeSize: number,
    public fragN = 20,
    private emit: (t: Tape) => void = () => {},
  ) {}

  /**
   * one match. `maker` = what is known about the resting order before this fill
   * (size = its total known size, exec = volume already filled before this fill, placed = time seen).
   */
  fill(takerId: string, makerId: string, ts: number, price: number, size: number, side: 1 | -1, maker?: { size: number; exec: number; placed?: number }) {
    if (!this.cur || this.cur.taker !== takerId) {
      this.flush();
      this.cur = { taker: takerId, t0: ts, t1: ts, side, vol: 0, pv: 0, fills: 0, makers: new Set() };
    }
    const c = this.cur;
    this.lastWall = Date.now();
    c.t1 = ts;
    c.vol += size;
    c.pv += price * size;
    c.fills++;
    c.makers.add(makerId);
    if (maker && maker.size >= this.largeSize) {
      const remaining = Math.max(0, maker.size - maker.exec - size);
      // keep the LARGEST large order hit; accumulate if the same order is hit again
      if (!c.large || maker.size > c.large.size) c.large = { size: maker.size, filled: size, remaining, age: maker.placed !== undefined ? ts - maker.placed : undefined };
      else if (maker.size === c.large.size) (c.large.filled += size), (c.large.remaining = remaining);
    }
  }

  /** close the open tape when no fill arrived for `idleMs` (wall clock) */
  flushIfIdle(now: number, idleMs: number) {
    if (this.cur && now - this.lastWall >= idleMs) this.flush();
  }
  private lastWall = 0;

  flush() {
    const c = this.cur;
    this.cur = null;
    if (!c || c.vol < this.minVolume) return;
    const cls: ImpactClass = c.large ? (c.large.remaining <= 1e-12 ? 'large-consumed' : 'large-survived') : c.makers.size > this.fragN ? 'fragmented' : 'concentrated';
    this.emit({ t0: c.t0, t1: c.t1, side: c.side, volume: c.vol, vwap: c.pv / c.vol, fills: c.fills, makers: c.makers.size, cls, large: c.large });
  }
}
