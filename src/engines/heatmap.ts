/**
 * Liquidity heatmap history (Bookmap / DeepDom / MotiveWave DOM-History style).
 *
 * The live L2 book is sampled every `intervalMs` into a column of
 * (price-bucket, size) pairs within ±rangeFrac of mid. Columns are kept in a
 * ring buffer. Each column records whether it was produced from LIVE data
 * or REPLAY so the renderer can never mislabel history.
 *
 * IMPORTANT: history exists only from the moment Veltrix started recording.
 * No free crypto source provides historical L2; we never back-fill it.
 */
import type { OrderBook } from './orderbook';

export interface HeatColumn {
  ts: number;
  /** bucket index (bucket = floor(pi / bucketTicks)) */
  rows: Int32Array;
  bid: Float32Array; // size on bid side for each row (0 if ask)
  ask: Float32Array;
  bestBid: number; // pi
  bestAsk: number; // pi
  /** levels sampled that had not been updated for > staleMs (Bookmap "extended depth" analogue) */
  source: 'live' | 'replay';
}

export interface HeatmapOptions {
  intervalMs: number;
  capacity: number;
  bucketTicks: number;
  rangeFrac: number;
}

export class HeatmapHistory {
  opts: HeatmapOptions;
  cols: HeatColumn[] = [];
  private start = 0; // ring start
  version = 0;
  lastSample = 0;
  maxSize = 0;

  constructor(o: Partial<HeatmapOptions> = {}) {
    this.opts = { intervalMs: 250, capacity: 14400, bucketTicks: 10, rangeFrac: 0.03, ...o };
  }

  get length() {
    return this.cols.length;
  }

  col(i: number): HeatColumn {
    return this.cols[(this.start + i) % this.cols.length];
  }

  clear() {
    this.cols = [];
    this.start = 0;
    this.lastSample = 0;
    this.version++;
    this.maxSize = 0;
  }

  /** sample the book if the interval elapsed. returns true if sampled. */
  maybeSample(book: OrderBook, now: number, source: 'live' | 'replay' = 'live'): boolean {
    if (!book.ready || now - this.lastSample < this.opts.intervalMs) return false;
    this.sample(book, now, source);
    return true;
  }

  sample(book: OrderBook, now: number, source: 'live' | 'replay' = 'live') {
    this.lastSample = now;
    const bt = this.opts.bucketTicks;
    const mid = book.midPi();
    if (!isFinite(mid)) return;
    const lo = mid * (1 - this.opts.rangeFrac),
      hi = mid * (1 + this.opts.rangeFrac);
    const acc = new Map<number, [number, number]>();
    for (const [pi, q] of book.bids) {
      if (pi < lo) continue;
      const r = Math.floor(pi / bt);
      const a = acc.get(r);
      if (a) a[0] += q;
      else acc.set(r, [q, 0]);
    }
    for (const [pi, q] of book.asks) {
      if (pi > hi) continue;
      const r = Math.floor(pi / bt);
      const a = acc.get(r);
      if (a) a[1] += q;
      else acc.set(r, [0, q]);
    }
    const n = acc.size;
    const rows = new Int32Array(n),
      bid = new Float32Array(n),
      ask = new Float32Array(n);
    let i = 0;
    for (const [r, [b, a]] of acc) {
      rows[i] = r;
      bid[i] = b;
      ask[i] = a;
      if (b > this.maxSize) this.maxSize = b;
      if (a > this.maxSize) this.maxSize = a;
      i++;
    }
    const col: HeatColumn = { ts: now, rows, bid, ask, bestBid: book.bestBid, bestAsk: book.bestAsk, source };
    if (this.cols.length < this.opts.capacity) this.cols.push(col);
    else {
      this.cols[this.start] = col;
      this.start = (this.start + 1) % this.cols.length;
    }
    this.version++;
  }

  /** index of first column with ts >= t */
  lowerBound(t: number) {
    let lo = 0,
      hi = this.cols.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.col(m).ts < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  firstTs() {
    return this.cols.length ? this.col(0).ts : 0;
  }
  lastTs() {
    return this.cols.length ? this.col(this.cols.length - 1).ts : 0;
  }

  /**
   * percentile of non-zero sizes among columns in [t0,t1] — used for the
   * adaptive upper cut-off (Bookmap "upper cut-off %" mode)
   */
  percentile(t0: number, t1: number, p: number): number {
    const i0 = this.lowerBound(t0),
      i1 = this.lowerBound(t1 + 1);
    const sample: number[] = [];
    const stride = Math.max(1, Math.floor((i1 - i0) / 200));
    for (let i = i0; i < i1; i += stride) {
      const c = this.col(i);
      for (let j = 0; j < c.rows.length; j++) {
        const v = c.bid[j] + c.ask[j];
        if (v > 0) sample.push(v);
      }
    }
    if (!sample.length) return 1;
    sample.sort((a, b) => a - b);
    return sample[Math.min(sample.length - 1, Math.floor(p * sample.length))];
  }
}

/** colour palettes (256-entry LUT, packed ABGR for little-endian ImageData) */
export type PaletteName = 'veltrix' | 'thermal' | 'greyscale' | 'ocean';

export function buildPalette(name: PaletteName): Uint32Array {
  const stops: Record<PaletteName, [number, number, number, number][]> = {
    // pos, r, g, b
    veltrix: [
      [0, 8, 11, 16],
      [0.12, 10, 30, 60],
      [0.3, 12, 80, 140],
      [0.5, 20, 170, 190],
      [0.7, 120, 230, 160],
      [0.85, 250, 220, 80],
      [1, 255, 255, 235],
    ],
    thermal: [
      [0, 0, 0, 0],
      [0.25, 20, 30, 150],
      [0.5, 230, 210, 40],
      [0.75, 250, 140, 20],
      [1, 255, 30, 20],
    ],
    greyscale: [
      [0, 6, 6, 8],
      [1, 255, 255, 255],
    ],
    ocean: [
      [0, 5, 8, 15],
      [0.4, 20, 60, 120],
      [0.7, 40, 160, 220],
      [1, 230, 250, 255],
    ],
  };
  const s = stops[name];
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < s.length - 2 && x > s[k + 1][0]) k++;
    const [p0, r0, g0, b0] = s[k],
      [p1, r1, g1, b1] = s[k + 1];
    const f = p1 === p0 ? 0 : (x - p0) / (p1 - p0);
    const r = Math.round(r0 + (r1 - r0) * f),
      g = Math.round(g0 + (g1 - g0) * f),
      b = Math.round(b0 + (b1 - b0) * f);
    lut[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }
  return lut;
}

/**
 * MotiveWave "DOM Power": history of total resting bid and ask size near the market and their
 * difference (bid − ask), from the recorded heatmap columns (so it covers everything since the
 * session connected, not just since the panel opened). `frac` limits the depth to ±frac of mid.
 * Columns are thinned to at most `maxPoints` by taking every n-th column (no averaging).
 */
export function domPower(h: HeatmapHistory, frac: number, maxPoints = 1500): { t: number[]; bid: number[]; ask: number[]; delta: number[] } {
  const n = h.length;
  const every = Math.max(1, Math.ceil(n / maxPoints));
  const bt = h.opts.bucketTicks;
  const t: number[] = [],
    bid: number[] = [],
    ask: number[] = [],
    delta: number[] = [];
  for (let i = (n - 1) % every; i < n; i += every) {
    // stepping back from the newest column so it is always included
    const c = h.col(i);
    const mid = (c.bestBid + c.bestAsk) / 2;
    if (!isFinite(mid)) continue;
    const lo = Math.floor((mid * (1 - frac)) / bt),
      hi = Math.floor((mid * (1 + frac)) / bt);
    let b = 0,
      a = 0;
    for (let k = 0; k < c.rows.length; k++) {
      const r = c.rows[k];
      if (r < lo || r > hi) continue;
      b += c.bid[k];
      a += c.ask[k];
    }
    t.push(c.ts);
    bid.push(b);
    ask.push(a);
    delta.push(b - a);
  }
  return { t, bid, ask, delta };
}

