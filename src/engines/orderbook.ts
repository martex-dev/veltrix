import type { DepthDiff, DepthSnapshot, LevelUpdate } from '../core/types';

export interface LevelChange {
  side: 1 | -1; // 1 bid, -1 ask
  pi: number;
  prev: number;
  next: number;
}

/**
 * L2 (market-by-price) order book keyed by integer price index.
 * Maintains best bid / best ask incrementally; reports every level change so
 * downstream engines (DOM pulling/stacking, heatmap, liquidity events) can
 * react without re-diffing the book.
 */
export class OrderBook {
  readonly tick: number;
  bids = new Map<number, number>();
  asks = new Map<number, number>();
  /** number of orders per level, when the venue publishes it (OKX) */
  bidsN = new Map<number, number>();
  asksN = new Map<number, number>();
  hasCounts = false;
  /** aggregated multi-venue books may legitimately cross — do not auto-clean them */
  allowCross = false;
  bestBid = -Infinity; // pi
  bestAsk = Infinity; // pi
  ts = 0;
  seq = 0;
  ready = false;
  updates = 0;

  private dec: number;
  constructor(tick: number) {
    this.tick = tick;
    // decimals of the tick size, so prices round-trip exactly (0.1 → 1, 1e-8 → 8)
    const s = tick.toString();
    this.dec = s.includes('e-') ? parseInt(s.split('e-')[1], 10) : (s.split('.')[1] ?? '').length;
  }

  toPi(price: number) {
    return Math.round(price / this.tick);
  }
  toPrice(pi: number) {
    return +(pi * this.tick).toFixed(this.dec);
  }

  reset() {
    this.bids.clear();
    this.asks.clear();
    this.bidsN.clear();
    this.asksN.clear();
    this.bestBid = -Infinity;
    this.bestAsk = Infinity;
    this.ready = false;
  }

  loadSnapshot(s: DepthSnapshot, onChange?: (c: LevelChange) => void) {
    // emit removals for levels that disappear vs. snapshot, so consumers stay in sync
    const nb = new Map<number, number>();
    const na = new Map<number, number>();
    this.bidsN.clear();
    this.asksN.clear();
    for (const [p, q, n] of s.bids)
      if (q > 0) {
        nb.set(this.toPi(p), q);
        if (n !== undefined) (this.bidsN.set(this.toPi(p), n), (this.hasCounts = true));
      }
    for (const [p, q, n] of s.asks)
      if (q > 0) {
        na.set(this.toPi(p), q);
        if (n !== undefined) (this.asksN.set(this.toPi(p), n), (this.hasCounts = true));
      }
    if (onChange) {
      for (const [pi, q] of this.bids) if (!nb.has(pi)) onChange({ side: 1, pi, prev: q, next: 0 });
      for (const [pi, q] of this.asks) if (!na.has(pi)) onChange({ side: -1, pi, prev: q, next: 0 });
      for (const [pi, q] of nb) if (this.bids.get(pi) !== q) onChange({ side: 1, pi, prev: this.bids.get(pi) ?? 0, next: q });
      for (const [pi, q] of na) if (this.asks.get(pi) !== q) onChange({ side: -1, pi, prev: this.asks.get(pi) ?? 0, next: q });
    }
    this.bids = nb;
    this.asks = na;
    this.ts = s.ts;
    this.seq = s.seq ?? 0;
    this.recomputeBest();
    this.ready = true;
  }

  private setLevel(side: 1 | -1, pi: number, q: number, onChange?: (c: LevelChange) => void, n?: number) {
    const m = side === 1 ? this.bids : this.asks;
    if (n !== undefined || q <= 0) {
      const nm = side === 1 ? this.bidsN : this.asksN;
      if (q <= 0) nm.delete(pi);
      else (nm.set(pi, n!), (this.hasCounts = true));
    }
    const prev = m.get(pi) ?? 0;
    if (prev === q) return;
    if (q <= 0) m.delete(pi);
    else m.set(pi, q);
    if (side === 1) {
      if (q > 0 && pi > this.bestBid) this.bestBid = pi;
      else if (q <= 0 && pi === this.bestBid) this.bestBid = maxKey(m);
    } else {
      if (q > 0 && pi < this.bestAsk) this.bestAsk = pi;
      else if (q <= 0 && pi === this.bestAsk) this.bestAsk = minKey(m);
    }
    onChange?.({ side, pi, prev, next: q > 0 ? q : 0 });
  }

  apply(d: { ts: number; bids: LevelUpdate[]; asks: LevelUpdate[] }, onChange?: (c: LevelChange) => void) {
    for (const [p, q, n] of d.bids) this.setLevel(1, this.toPi(p), q, onChange, n);
    for (const [p, q, n] of d.asks) this.setLevel(-1, this.toPi(p), q, onChange, n);
    this.ts = d.ts;
    this.updates++;
    // a crossed book after an update means a stale side; clean it (single-venue books never stay crossed)
    if (!this.allowCross && this.bestBid >= this.bestAsk && isFinite(this.bestBid) && isFinite(this.bestAsk)) this.uncross(onChange);
  }

  /** remove stale levels that cross the opposite best (can happen with out-of-range levels) */
  private uncross(onChange?: (c: LevelChange) => void) {
    // the side updated most recently is assumed correct; drop the older crossing levels on both sides conservatively
    let guard = 0;
    while (this.bestBid >= this.bestAsk && guard++ < 10000) {
      const bq = this.bids.get(this.bestBid) ?? 0;
      const aq = this.asks.get(this.bestAsk) ?? 0;
      if (bq <= aq) this.setLevel(1, this.bestBid, 0, onChange);
      else this.setLevel(-1, this.bestAsk, 0, onChange);
    }
  }

  recomputeBest() {
    this.bestBid = maxKey(this.bids);
    this.bestAsk = minKey(this.asks);
  }

  /** drop levels beyond ±frac of mid to bound memory */
  prune(frac: number, onChange?: (c: LevelChange) => void) {
    const mid = this.midPi();
    if (!isFinite(mid)) return;
    const lo = mid * (1 - frac),
      hi = mid * (1 + frac);
    for (const pi of this.bids.keys()) if (pi < lo) this.setLevel(1, pi, 0, onChange);
    for (const pi of this.asks.keys()) if (pi > hi) this.setLevel(-1, pi, 0, onChange);
  }

  midPi() {
    return (this.bestBid + this.bestAsk) / 2;
  }
  mid() {
    return this.midPi() * this.tick;
  }
  spreadTicks() {
    return this.bestAsk - this.bestBid;
  }

  size(side: 1 | -1, pi: number) {
    return (side === 1 ? this.bids : this.asks).get(pi) ?? 0;
  }

  count(side: 1 | -1, pi: number) {
    return (side === 1 ? this.bidsN : this.asksN).get(pi);
  }

  /** top-N levels, sorted best first */
  top(side: 1 | -1, n: number): [number, number][] {
    return topLevels(side === 1 ? this.bids : this.asks, side, n);
  }

  /** sum of size within `levels` ticks from best (inclusive) */
  depthWithin(side: 1 | -1, ticks: number): number {
    let s = 0;
    if (side === 1) {
      for (const [pi, q] of this.bids) if (pi >= this.bestBid - ticks) s += q;
    } else {
      for (const [pi, q] of this.asks) if (pi <= this.bestAsk + ticks) s += q;
    }
    return s;
  }

  /**
   * Walk the book to fill a market order of `qty` (base units).
   * Returns VWAP fill price, filled quantity and levels consumed. Does not mutate.
   */
  simulateMarket(side: 'buy' | 'sell', qty: number): { filled: number; vwap: number; levels: number; worst: number } {
    const lv = this.top(side === 'buy' ? -1 : 1, 5000);
    let rem = qty,
      notional = 0,
      levels = 0,
      worst = NaN;
    for (const [pi, q] of lv) {
      if (rem <= 0) break;
      const take = Math.min(q, rem);
      notional += take * pi * this.tick;
      rem -= take;
      levels++;
      worst = pi * this.tick;
    }
    const filled = qty - rem;
    return { filled, vwap: filled > 0 ? notional / filled : NaN, levels, worst };
  }
}

function maxKey(m: Map<number, number>) {
  let b = -Infinity;
  for (const k of m.keys()) if (k > b) b = k;
  return b;
}
function minKey(m: Map<number, number>) {
  let b = Infinity;
  for (const k of m.keys()) if (k < b) b = k;
  return b;
}

/**
 * Binance-style diff-depth synchroniser.
 * Implements the documented procedure: buffer diffs, load REST snapshot,
 * discard diffs with lastSeq <= snapshot seq, require the first applied diff
 * to straddle snapshot seq+1, then require contiguous sequences. Any break
 * is reported as a gap so the connector can resync.
 */
export class DepthSync {
  private buffer: DepthDiff[] = [];
  private synced = false;
  private lastSeq = 0;
  /** snapshot id still awaiting its straddling first diff (no buffered diff covered it) */
  private pendingSnap = 0;
  gaps = 0;
  /** 'spot' uses U == prev u + 1; 'futures' uses pu == prev u */
  constructor(private mode: 'spot' | 'futures' = 'spot') {}

  get isSynced() {
    return this.synced;
  }

  reset() {
    this.buffer = [];
    this.synced = false;
    this.lastSeq = 0;
    this.pendingSnap = 0;
  }

  /** returns diffs ready to apply after a snapshot is loaded */
  onSnapshot(seq: number): { apply: DepthDiff[]; ok: boolean } {
    const out: DepthDiff[] = [];
    let first = true;
    const fut = this.mode === 'futures';
    for (const d of this.buffer) {
      const U = d.firstSeq ?? 0,
        u = d.lastSeq ?? 0;
      // spot: drop u <= lastUpdateId; futures: drop u < lastUpdateId
      if (fut ? u < seq : u <= seq) continue;
      if (first) {
        const straddles = fut ? U <= seq && u >= seq : U <= seq + 1 && u >= seq + 1;
        if (!straddles) {
          this.buffer = [];
          return { apply: [], ok: false };
        }
        first = false;
      }
      out.push(d);
    }
    this.buffer = [];
    this.synced = true;
    this.lastSeq = out.length ? out[out.length - 1].lastSeq ?? seq : seq;
    // if nothing buffered covered the snapshot yet, the next live diff must straddle it
    this.pendingSnap = out.length ? 0 : seq;
    return { apply: out, ok: true };
  }

  /**
   * Feed a live diff. Returns 'buffer' before sync, 'apply' when contiguous,
   * 'stale' for already-covered diffs and 'gap' when continuity broke.
   */
  onDiff(d: DepthDiff): 'buffer' | 'apply' | 'gap' | 'stale' {
    if (!this.synced) {
      this.buffer.push(d);
      if (this.buffer.length > 5000) this.buffer.shift();
      return 'buffer';
    }
    const last = d.lastSeq ?? 0;
    if (this.pendingSnap) {
      const seq = this.pendingSnap,
        U = d.firstSeq ?? 0;
      const fut = this.mode === 'futures';
      if (fut ? last < seq : last <= seq) return 'stale';
      const straddles = fut ? U <= seq && last >= seq : U <= seq + 1 && last >= seq + 1;
      if (!straddles) {
        this.gaps++;
        this.synced = false;
        this.pendingSnap = 0;
        this.buffer = [d];
        return 'gap';
      }
      this.pendingSnap = 0;
      this.lastSeq = last;
      return 'apply';
    }
    if (last <= this.lastSeq) return 'stale';
    const contiguous =
      this.mode === 'futures' && d.prevSeq !== undefined ? d.prevSeq === this.lastSeq : (d.firstSeq ?? 0) <= this.lastSeq + 1;
    if (!contiguous) {
      this.gaps++;
      this.synced = false;
      this.buffer = [d];
      return 'gap';
    }
    this.lastSeq = last;
    return 'apply';
  }
}

/**
 * The best `n` levels of one side, best first. For small n a single pass keeps a short sorted
 * list (O(levels · n) worst case, usually ~O(levels)) instead of copying and sorting the whole
 * side — the DOM and heatmap ask for a handful of levels every frame on books with thousands.
 * `bound`: only levels at or beyond it count (bids ≤ bound, asks ≥ bound).
 */
export function topLevels(m: Map<number, number>, side: 1 | -1, n: number, bound?: number): [number, number][] {
  if (n <= 0) return [];
  const better = side === 1 ? (a: number, b: number) => a > b : (a: number, b: number) => a < b;
  if (n > 64) {
    const arr = [...m.entries()].filter(([p]) => bound === undefined || !better(p, bound));
    arr.sort((a, b) => (side === 1 ? b[0] - a[0] : a[0] - b[0]));
    return arr.slice(0, n);
  }
  const out: [number, number][] = [];
  for (const [p, q] of m) {
    if (bound !== undefined && better(p, bound)) continue;
    if (out.length === n && !better(p, out[n - 1][0])) continue;
    let i = out.length < n ? out.length : n - 1;
    if (out.length < n) out.push([p, q]);
    else out[i] = [p, q];
    while (i > 0 && better(out[i][0], out[i - 1][0])) {
      const t = out[i];
      out[i] = out[i - 1];
      out[i - 1] = t;
      i--;
    }
  }
  return out;
}
