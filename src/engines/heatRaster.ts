/**
 * Incremental heatmap raster.
 *
 * Holds the liquidity of every pixel of the visible heatmap. Pixels sit on an ABSOLUTE grid in time
 * (pixel n covers [n/k, (n+1)/k) ms since the epoch), stored as a ring in x, so scrolling costs
 * nothing and an update only repaints from the last painted column to the right edge. The result is
 * identical to a full repaint; anything that moves the grid (zoom, price pan, resize, another
 * session, scrolling back) triggers one.
 *
 * Pixel value: the largest size sampled inside the pixel, or with `depthLast` the latest sample.
 */
import type { HeatmapHistory } from './heatmap';

export interface RasterView {
  hm: HeatmapHistory;
  /** device pixels */
  W: number;
  H: number;
  /** device pixels per ms */
  k: number;
  /** time at the left edge */
  t0: number;
  /** price index at the top edge, and device pixels per price index */
  piTop: number;
  ppt: number;
  depthLast: boolean;
  /** only the N rows nearest the touch on each side (0 = all) */
  levels?: number;
  /** each row shows the total resting size from the touch out to it */
  cumulative?: boolean;
  /** the newest column extends to here */
  now: number;
}

export class HeatRaster {
  buf = new Float32Array(0);
  W = 0;
  H = 0;
  /** absolute pixel of the left edge */
  left = 0;
  /** changes when any pixel or the left edge changed */
  version = 0;
  fullRepaints = 0;
  private key = '';
  private hm: HeatmapHistory | null = null;
  private hmVersion = -1;
  private lastTs = NaN; // newest column painted
  private nowPx = NaN;

  /** bring the raster up to date with the view; returns true if anything changed */
  update(v: RasterView): boolean {
    const { hm, W, H, k, depthLast } = v;
    const levels = v.levels ?? 0,
      cumulative = !!v.cumulative,
      shaped = levels > 0 || cumulative;
    const bt = hm.opts.bucketTicks;
    const left = Math.floor(v.t0 * k);
    const nowPx = Math.ceil(v.now * k);
    const key = `${W}|${H}|${k}|${v.piTop}|${v.ppt}|${bt}|${depthLast}|${levels}|${cumulative}`;
    // position of the newest painted column; gone (cleared, rolled off) → full repaint
    let li = Number.isFinite(this.lastTs) ? hm.lowerBound(this.lastTs) : -1;
    if (li >= 0 && (li >= hm.length || hm.tsAt(li) !== this.lastTs)) li = -1;
    const full = key !== this.key || hm !== this.hm || left < this.left || left - this.left >= W || li < 0;
    if (!full && left === this.left && hm.version === this.hmVersion && (nowPx === this.nowPx || Math.floor(this.lastTs * k) - left >= W)) return false;

    if (full) {
      this.fullRepaints++;
      if (this.buf.length !== W * H) this.buf = new Float32Array(W * H);
      else this.buf.fill(0);
      this.W = W;
      this.H = H;
      this.key = key;
      this.hm = hm;
    }
    const right = left + W;
    let from = left;
    if (!full) {
      // the newest painted column, whose extent has changed, or the pixels that scrolled in — whichever is earlier
      from = Math.max(left, Math.min(this.left + W, Math.floor(this.lastTs * k)));
      this.clear(from, right);
    }
    this.left = left;
    // first column whose extent reaches past `from`: the one before the first starting beyond it
    let i = 0,
      hi = hm.length;
    while (i < hi) {
      const m = (i + hi) >> 1;
      if (hm.tsAt(m) * k <= from) i = m + 1;
      else hi = m;
    }
    for (i = Math.max(0, i - 1); i < hm.length; i++) {
      let xa = Math.floor(hm.tsAt(i) * k);
      if (xa >= right) break;
      let xb = Math.ceil((i + 1 < hm.length ? hm.tsAt(i + 1) : v.now) * k);
      xb = Math.min(right, Math.max(xb, xa + 1));
      xa = Math.max(from, xa);
      if (xb <= xa) continue;
      const c = hm.col(i);
      const sizes = shaped ? shapeColumn(c, levels, cumulative) : null;
      if (depthLast) this.clear(xa, xb);
      for (let x = xa; x < xb; x++) {
        const px = x % W;
        for (let j = 0; j < c.rows.length; j++) {
          const q = sizes ? sizes[j] : c.bid[j] + c.ask[j];
          if (q <= 0) continue;
          const r = c.rows[j];
          let ya = Math.floor((v.piTop - (r + 1) * bt) * v.ppt),
            yb = Math.ceil((v.piTop - r * bt) * v.ppt);
          if (yb <= 0 || ya >= H) continue;
          if (ya < 0) ya = 0;
          yb = Math.min(H, Math.max(yb, ya + 1));
          for (let o = ya * W + px, e = yb * W; o < e; o += W) if (depthLast || this.buf[o] < q) this.buf[o] = q;
        }
      }
    }
    this.lastTs = hm.lastTs() || NaN;
    this.hmVersion = hm.version;
    this.nowPx = nowPx;
    this.version++;
    return true;
  }

  /** clear absolute pixel columns [a, b) */
  private clear(a: number, b: number) {
    const { W, H, buf } = this;
    for (let x = Math.max(a, b - W); x < b; x++) for (let o = x % W, e = W * H; o < e; o += W) buf[o] = 0;
  }

  /** value at view pixel (x, y) */
  at(x: number, y: number) {
    return this.buf[y * this.W + ((this.left + x) % this.W)];
  }

  /** value below which a share `cut` of the (sampled) non-empty pixels lies; 1 when empty */
  cutoff(cut: number): number {
    const { buf } = this;
    const stride = Math.max(1, Math.floor(buf.length / 40000));
    const a = new Float32Array(Math.ceil(buf.length / stride));
    let n = 0;
    for (let i = 0; i < buf.length; i += stride) if (buf[i] > 0) a[n++] = buf[i];
    return n ? quickselect(a, n, Math.min(n - 1, Math.floor(cut * n))) : 1;
  }

  /** pixels averaged over ±r rows; the raster itself keeps the exact sizes */
  private smoothed(r: number): Float32Array {
    const { W, H, buf } = this;
    if (this.blur.length !== buf.length) this.blur = new Float32Array(buf.length);
    const out = this.blur,
      sum = new Float64Array(W);
    for (let y = 0; y < Math.min(r, H); y++) for (let x = 0; x < W; x++) sum[x] += buf[y * W + x];
    for (let y = 0; y < H; y++) {
      const add = y + r,
        sub = y - r - 1;
      const n = Math.min(H - 1, y + r) - Math.max(0, y - r) + 1;
      for (let x = 0; x < W; x++) {
        if (add < H) sum[x] += buf[add * W + x];
        if (sub >= 0) sum[x] -= buf[sub * W + x];
        const v = sum[x] / n;
        out[y * W + x] = v > 1e-9 ? v : 0; // rounding left over from the running sum
      }
    }
    return out;
  }
  private blur = new Float32Array(0);

  /** colour the view into packed pixels: `lut` maps 0…cap onto its entries; sizes below `floor` count as empty, `smooth` averages over ±N rows */
  colour(out: Uint32Array, cap: number, lut: Uint32Array, empty: number, floor = 0, smooth = 0) {
    const { W, H } = this;
    const buf = smooth > 0 ? this.smoothed(smooth) : this.buf;
    const s = this.left % W;
    const top = lut.length - 1,
      kc = top / cap;
    for (let y = 0; y < H; y++) {
      let o = y * W;
      const row = o;
      for (let p = row + s; p < row + W; p++) {
        const v = buf[p];
        out[o++] = v > floor ? lut[v >= cap ? top : (v * kc) | 0] : empty;
      }
      for (let p = row; p < row + s; p++) {
        const v = buf[p];
        out[o++] = v > floor ? lut[v >= cap ? top : (v * kc) | 0] : empty;
      }
    }
  }
}

/**
 * Sizes of a column's rows (ascending price) with a depth limit and/or added up from the touch:
 * bids run downwards from the highest, asks upwards from the lowest.
 */
export function shapeColumn(c: { rows: Int32Array; bid: Float32Array; ask: Float32Array }, levels: number, cumulative: boolean): Float32Array {
  const out = new Float32Array(c.rows.length);
  const side = (a: Float32Array, from: number, to: number, d: number) => {
    let n = 0,
      run = 0;
    for (let j = from; j !== to; j += d) {
      if (!(a[j] > 0)) continue;
      if (levels > 0 && ++n > levels) break;
      run += a[j];
      out[j] += cumulative ? run : a[j];
    }
  };
  side(c.bid, c.rows.length - 1, -1, -1);
  side(c.ask, 0, c.rows.length, 1);
  return out;
}

/** k-th smallest (0-based) of a[0…n−1]; reorders a */
export function quickselect(a: Float32Array | Float64Array, n: number, k: number): number {
  let lo = 0,
    hi = n - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo,
      j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const t = a[i];
        a[i++] = a[j];
        a[j--] = t;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return a[k];
}
