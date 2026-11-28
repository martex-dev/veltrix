import type { Side, Trade } from '../core/types';

/**
 * Columnar, append-only trade store (ring buffer over typed arrays).
 * It is the single source of truth from which footprints, bars, profiles,
 * tape and analytics are (re)derived — so any parameter change can rebuild
 * deterministically from identical inputs.
 */
export class TradeStore {
  readonly capacity: number;
  ts: Float64Array;
  price: Float64Array;
  size: Float64Array;
  /** 1 = buy aggressor, -1 = sell aggressor */
  side: Int8Array;
  private head = 0; // next write index
  private count = 0;
  /** total ever appended (monotonic) */
  total = 0;
  lastTs = 0;

  constructor(capacity = 1_000_000) {
    this.capacity = capacity;
    this.ts = new Float64Array(capacity);
    this.price = new Float64Array(capacity);
    this.size = new Float64Array(capacity);
    this.side = new Int8Array(capacity);
  }

  get length() {
    return this.count;
  }

  push(t: Trade) {
    const i = this.head;
    this.ts[i] = t.ts;
    this.price[i] = t.price;
    this.size[i] = t.size;
    this.side[i] = t.side === 'buy' ? 1 : -1;
    this.head = (i + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    this.total++;
    this.lastTs = t.ts;
  }

  /** physical index of logical index k (0 = oldest) */
  idx(k: number): number {
    const start = (this.head - this.count + this.capacity) % this.capacity;
    return (start + k) % this.capacity;
  }

  get(k: number): Trade {
    const i = this.idx(k);
    return { ts: this.ts[i], price: this.price[i], size: this.size[i], side: (this.side[i] > 0 ? 'buy' : 'sell') as Side };
  }

  forEach(fn: (ts: number, price: number, size: number, side: number, k: number) => void, fromK = 0) {
    for (let k = fromK; k < this.count; k++) {
      const i = this.idx(k);
      fn(this.ts[i], this.price[i], this.size[i], this.side[i], k);
    }
  }

  /** first logical index with ts >= t (binary search; ts is non-decreasing) */
  lowerBound(t: number): number {
    let lo = 0,
      hi = this.count;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.ts[this.idx(m)] < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  firstTs() {
    return this.count ? this.ts[this.idx(0)] : 0;
  }

  clear() {
    this.head = 0;
    this.count = 0;
    this.total = 0;
    this.lastTs = 0;
  }
}
