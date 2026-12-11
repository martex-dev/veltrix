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

/** what is known about a column without decoding its rows */
export interface HeatMeta {
  ts: number;
  bestBid: number; // pi
  bestAsk: number; // pi
  source: 'live' | 'replay';
}

export interface HeatColumn extends HeatMeta {
  /** bucket index (bucket = floor(pi / bucketTicks)), ascending */
  rows: Int32Array;
  bid: Float32Array; // size on bid side for each row (0 if ask)
  ask: Float32Array;
}

export interface HeatmapOptions {
  intervalMs: number;
  capacity: number;
  bucketTicks: number;
  rangeFrac: number;
}

/** one full column every KEY columns; the others store only the rows that changed */
const KEY = 64;

/**
 * Stored column: n row indices (Int32) followed by n sizes (Float32): positive = bid, negative = ask,
 * 0 = row now empty. A row with both sides has two consecutive entries (bid, then ask).
 */
interface Stored extends HeatMeta {
  data: ArrayBuffer;
}

/** bid and ask size per row, as dense arrays around the traded range */
class DenseRows {
  base = 0;
  bid = new Float32Array(0);
  ask = new Float32Array(0);

  reset() {
    this.bid.fill(0);
    this.ask.fill(0);
  }
  /** make rows lo…hi addressable */
  cover(lo: number, hi: number) {
    const n = this.bid.length;
    if (n && lo >= this.base && hi < this.base + n) return;
    const empty = n === 0;
    const a = Math.min(lo - 256, empty ? Infinity : this.base),
      b = Math.max(hi + 257, empty ? -Infinity : this.base + n);
    const bid = new Float32Array(b - a),
      ask = new Float32Array(b - a);
    if (!empty) {
      bid.set(this.bid, this.base - a);
      ask.set(this.ask, this.base - a);
    }
    this.base = a;
    this.bid = bid;
    this.ask = ask;
  }
  apply(data: ArrayBuffer) {
    const n = data.byteLength / 8;
    if (!n) return;
    const rows = new Int32Array(data, 0, n),
      q = new Float32Array(data, n * 4, n);
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < n; i++) {
      if (rows[i] < lo) lo = rows[i];
      if (rows[i] > hi) hi = rows[i];
    }
    this.cover(lo, hi);
    const { base, bid, ask } = this;
    for (let i = 0; i < n; i++) {
      const r = rows[i] - base,
        v = q[i];
      if (i > 0 && rows[i] === rows[i - 1]) ask[r] = -v;
      else {
        bid[r] = v > 0 ? v : 0;
        ask[r] = v < 0 ? -v : 0;
      }
    }
  }
}

function pack(rows: number[], q: number[]): ArrayBuffer {
  const data = new ArrayBuffer(rows.length * 8);
  new Int32Array(data, 0, rows.length).set(rows);
  new Float32Array(data, rows.length * 4, rows.length).set(q);
  return data;
}

/**
 * Column history as a ring. Consecutive order-book samples are nearly identical, so only changed
 * rows are stored, with a full column every KEY columns; `col(i)` rebuilds a column by replaying
 * from the last full one (microseconds). Sizes are exact (Float32, as sampled).
 */
export class HeatmapHistory {
  opts: HeatmapOptions;
  private ring: Stored[] = [];
  /** columns ever stored; column number q lives in ring[q % (capacity + KEY)] */
  private total = 0;
  version = 0;
  lastSample = 0;
  maxSize = 0;
  /** the newest column, to find what changed */
  private head = new DenseRows();
  /** replay state: `cur` holds column number `curAt` */
  private cur = new DenseRows();
  private curAt = -1;

  constructor(o: Partial<HeatmapOptions> = {}) {
    this.opts = { intervalMs: 250, capacity: 14400, bucketTicks: 10, rangeFrac: 0.03, ...o };
  }

  get length() {
    return Math.min(this.total, this.opts.capacity);
  }

  /** bytes held by the stored columns */
  get bytes() {
    return this.ring.reduce((a, c) => a + c.data.byteLength, 0);
  }

  private stored(q: number) {
    return this.ring[q % (this.opts.capacity + KEY)];
  }

  /** time and best prices of column i (0 = oldest), without rebuilding its rows */
  meta(i: number): HeatMeta {
    return this.stored(this.total - this.length + i);
  }

  tsAt(i: number): number {
    return this.stored(this.total - this.length + i).ts;
  }

  /** column i (0 = oldest) with its rows */
  col(i: number): HeatColumn {
    const q = this.total - this.length + i;
    const key = q - (q % KEY);
    if (this.curAt < key || this.curAt > q) {
      this.cur.reset();
      this.curAt = key - 1;
    }
    while (this.curAt < q) this.cur.apply(this.stored(++this.curAt).data);
    const { bid: db, ask: da, base } = this.cur;
    let n = 0;
    for (let k = 0; k < db.length; k++) if (db[k] !== 0 || da[k] !== 0) n++;
    const rows = new Int32Array(n),
      bid = new Float32Array(n),
      ask = new Float32Array(n);
    n = 0;
    for (let k = 0; k < db.length; k++)
      if (db[k] !== 0 || da[k] !== 0) {
        rows[n] = base + k;
        bid[n] = db[k];
        ask[n++] = da[k];
      }
    const m = this.stored(q);
    return { ts: m.ts, bestBid: m.bestBid, bestAsk: m.bestAsk, source: m.source, rows, bid, ask };
  }

  clear() {
    this.ring = [];
    this.total = 0;
    this.head = new DenseRows();
    this.cur = new DenseRows();
    this.curAt = -1;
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
    let rLo = Infinity,
      rHi = -Infinity;
    for (const [r, [b, a]] of acc) {
      if (b > this.maxSize) this.maxSize = b;
      if (a > this.maxSize) this.maxSize = a;
      if (r < rLo) rLo = r;
      if (r > rHi) rHi = r;
    }
    const full = this.total % KEY === 0;
    const rows: number[] = [],
      qs: number[] = [];
    const put = (r: number, b: number, a: number) => {
      rows.push(r);
      qs.push(b > 0 ? b : -a);
      if (b > 0 && a > 0) {
        rows.push(r);
        qs.push(-a);
      }
    };
    if (full) this.head.reset();
    if (acc.size) this.head.cover(rLo, rHi);
    const { base, bid, ask } = this.head;
    if (!full)
      for (let k = 0; k < bid.length; k++)
        if ((bid[k] !== 0 || ask[k] !== 0) && !acc.has(base + k)) {
          put(base + k, 0, 0); // row emptied
          bid[k] = ask[k] = 0;
        }
    for (const [r, v] of acc) {
      const b = Math.fround(v[0]),
        a = Math.fround(v[1]),
        k = r - base;
      if (bid[k] === b && ask[k] === a) continue;
      put(r, b, a);
      bid[k] = b;
      ask[k] = a;
    }
    this.ring[this.total % (this.opts.capacity + KEY)] = { ts: now, bestBid: book.bestBid, bestAsk: book.bestAsk, source, data: pack(rows, qs) };
    this.total++;
    this.version++;
  }

  /** index of first column with ts >= t */
  lowerBound(t: number) {
    let lo = 0,
      hi = this.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.tsAt(m) < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  firstTs() {
    return this.length ? this.tsAt(0) : 0;
  }
  lastTs() {
    return this.length ? this.tsAt(this.length - 1) : 0;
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
export type PaletteName = 'veltrix' | 'thermal' | 'greyscale' | 'ocean' | 'ember';

export function buildPalette(name: PaletteName): Uint32Array {
  const stops: Record<PaletteName, [number, number, number, number][]> = {
    // pos, r, g, b
    // ordinary liquidity in quiet slate that sinks into the background, only the largest sizes in
    // lamp-warm amber and cream (session 23: the lower third no longer reads as blue noise)
    ember: [
      [0, 18, 20, 23],
      [0.3, 22, 27, 34],
      [0.5, 30, 45, 63],
      [0.66, 52, 84, 112],
      [0.78, 118, 122, 112],
      [0.88, 214, 162, 74],
      [0.96, 242, 206, 132],
      [1, 250, 240, 214],
    ],
    veltrix: [
      [0, 18, 20, 23],
      [0.12, 10, 30, 60],
      [0.3, 12, 80, 140],
      [0.5, 20, 170, 190],
      [0.7, 120, 230, 160],
      [0.85, 250, 220, 80],
      [1, 255, 255, 235],
    ],
    thermal: [
      [0, 18, 20, 23],
      [0.25, 20, 30, 150],
      [0.5, 230, 210, 40],
      [0.75, 250, 140, 20],
      [1, 255, 30, 20],
    ],
    greyscale: [
      [0, 18, 20, 23],
      [1, 255, 255, 255],
    ],
    ocean: [
      [0, 18, 20, 23],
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
 * Colour table for sizes 0…cap. The scale is logarithmic from `lo` (dark) to `cap` (brightest), because
 * resting sizes are: a linear scale shows a few walls and nothing else. `gamma` > 1 darkens the middle.
 */
export function toneTable(palette: Uint32Array, lo: number, cap: number, gamma = 1, n = 4096): Uint32Array {
  const out = new Uint32Array(n);
  const l = Math.max(lo, cap * 1e-4),
    k = Math.log(Math.max(1.0001, cap / l));
  for (let i = 0; i < n; i++) {
    const v = (i / (n - 1)) * cap;
    const f = v <= l ? 0 : Math.min(1, Math.log(v / l) / k);
    out[i] = palette[Math.min(255, Math.round(Math.pow(f, gamma) * 255))];
  }
  return out;
}

/**
 * Colour limits that follow the market without flickering: a new measurement moves them by a small
 * step, unless it is more than `jump` times off (another instrument, another zoom).
 */
export function easeLimit(old: number, want: number, step = 0.08, jump = 3): number {
  if (!(old > 0) || !(want > 0) || want / old > jump || old / want > jump) return want;
  return Math.exp(Math.log(old) * (1 - step) + Math.log(want) * step);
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

