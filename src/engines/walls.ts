/**
 * Resting-liquidity walls: price rows that hold far more than their neighbours, and for how long.
 *
 * Fed with the heatmap's book samples. A row is a wall while its size is at least `mult` times the
 * median row and it stays above half of its own peak; it is forgotten once it falls below that.
 * The age starts when the row first qualified, so it can never reach back before the recording.
 */
export interface Wall {
  /** price row (bucket index of the heatmap) */
  row: number;
  side: 1 | -1;
  size: number;
  /** largest size seen while it has been a wall */
  peak: number;
  since: number;
}

export interface BookColumn {
  ts: number;
  rows: Int32Array;
  bid: Float32Array;
  ask: Float32Array;
}

export class WallTracker {
  private walls = new Map<number, Wall>(); // key row*2 + (bid ? 1 : 0)
  lastTs = -Infinity;
  median = NaN;

  constructor(public opts = { mult: 5, rangeRows: 400 }) {}

  clear() {
    this.walls.clear();
    this.lastTs = -Infinity;
    this.median = NaN;
  }

  /** `mid` in rows: only rows within `rangeRows` of it count */
  add(c: BookColumn, mid: number) {
    if (c.ts <= this.lastTs) return;
    this.lastTs = c.ts;
    const near: number[] = [];
    for (let j = 0; j < c.rows.length; j++) if (Math.abs(c.rows[j] - mid) <= this.opts.rangeRows) near.push(Math.max(c.bid[j], c.ask[j]));
    if (near.length < 8) return;
    near.sort((a, b) => a - b);
    this.median = near[near.length >> 1];
    const min = this.median * this.opts.mult;
    const seen = new Set<number>();
    for (let j = 0; j < c.rows.length; j++) {
      const row = c.rows[j];
      if (Math.abs(row - mid) > this.opts.rangeRows) continue;
      for (const side of [1, -1] as const) {
        const q = side > 0 ? c.bid[j] : c.ask[j];
        if (!(q > 0)) continue;
        const key = row * 2 + (side > 0 ? 1 : 0);
        const w = this.walls.get(key);
        if (w) {
          if (q < w.peak / 2 || q < min / 2) continue;
          w.size = q;
          w.peak = Math.max(w.peak, q);
          seen.add(key);
        } else if (q >= min) {
          this.walls.set(key, { row, side, size: q, peak: q, since: c.ts });
          seen.add(key);
        }
      }
    }
    for (const k of this.walls.keys()) if (!seen.has(k)) this.walls.delete(k);
  }

  /** largest first */
  top(n: number): Wall[] {
    return [...this.walls.values()].sort((a, b) => b.size - a.size).slice(0, n);
  }
}
