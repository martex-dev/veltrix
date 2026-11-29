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
