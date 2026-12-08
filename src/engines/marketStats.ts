/**
 * Market statistics by size range (after DeepCharts' Market Statistics, Deep Delta and Instant Speed
 * of Tape): how often trades of each size occur and who was the aggressor, cumulative delta per size
 * class, and the volume traded per short time window.
 */
import type { TradeStore } from './tradeStore';

export interface Order {
  t: number;
  side: number;
  size: number;
  pv: number;
}

/**
 * Trades between two times. With `merge`, fills that follow each other with the same time and
 * aggressor count as one order (one market order sweeping several prices).
 */
export function forOrders(store: TradeStore, t0: number, t1: number, merge: boolean, fn: (o: Order) => void) {
  let cur: Order | null = null;
  for (let k = store.lowerBound(t0); k < store.length; k++) {
    const i = store.idx(k);
    const t = store.ts[i];
    if (t > t1) break;
    if (merge && cur && cur.t === t && cur.side === store.side[i]) {
      cur.size += store.size[i];
      cur.pv += store.size[i] * store.price[i];
      continue;
    }
    if (cur) fn(cur);
    cur = { t, side: store.side[i], size: store.size[i], pv: store.size[i] * store.price[i] };
  }
  if (cur) fn(cur);
}

/** lower bounds of size classes on a 1-2-5 scale: from the median of the sizes to their 99.9th percentile, at most `max` classes; the first is 0 */
export function niceEdges(sizes: number[], max = 8): number[] {
  const a = sizes.filter((x) => x > 0).sort((x, y) => x - y);
  if (!a.length) return [0];
  const q = (f: number) => a[Math.min(a.length - 1, Math.floor(f * a.length))];
  const all: number[] = [];
  for (let e = Math.floor(Math.log10(q(0.5))); e <= Math.log10(q(0.999)); e++) for (const m of [1, 2, 5]) all.push(+(m * Math.pow(10, e)).toPrecision(1));
  const inside = all.filter((x) => x >= q(0.5) && x <= q(0.999));
  // too many classes: keep evenly spaced ones, always the largest
  const step = Math.max(1, Math.ceil(inside.length / (max - 1)));
  const out: number[] = [];
  for (let i = inside.length - 1; i >= 0; i -= step) out.unshift(inside[i]);
  return [0, ...out];
}

/** index of the class holding x (edges ascending, first edge = lowest) */
export function classOf(edges: number[], x: number): number {
  let i = edges.length - 1;
  while (i > 0 && x < edges[i]) i--;
  return i;
}

export interface SizeRow {
  from: number;
  to: number;
  n: number;
  buyN: number;
  buy: number;
  sell: number;
  vwap: number;
}

export function sizeTable(store: TradeStore, t0: number, t1: number, edges: number[], merge: boolean): SizeRow[] {
  const rows = edges.map((from, i) => ({ from, to: edges[i + 1] ?? Infinity, n: 0, buyN: 0, buy: 0, sell: 0, pv: 0 }));
  forOrders(store, t0, t1, merge, (o) => {
    const r = rows[classOf(edges, o.size)];
    r.n++;
    r.pv += o.pv;
    if (o.side > 0) {
      r.buyN++;
      r.buy += o.size;
    } else r.sell += o.size;
  });
  return rows.map(({ pv, ...r }) => ({ ...r, vwap: r.buy + r.sell > 0 ? pv / (r.buy + r.sell) : NaN }));
}

/** cumulative delta of each size class, sampled at the end of every `stepMs` */
export function cvdBySize(store: TradeStore, t0: number, t1: number, edges: number[], stepMs: number, merge: boolean): { t: number[]; cvd: number[][]; price: number[] } {
  const n = Math.max(1, Math.ceil((t1 - t0) / stepMs));
  const d = edges.map(() => new Float64Array(n));
  const price = new Array<number>(n).fill(NaN);
  forOrders(store, t0, t1, merge, (o) => {
    const k = Math.min(n - 1, Math.floor((o.t - t0) / stepMs));
    d[classOf(edges, o.size)][k] += o.side * o.size;
    price[k] = o.pv / o.size;
  });
  for (let k = 1; k < n; k++) if (isNaN(price[k])) price[k] = price[k - 1];
  return {
    t: Array.from({ length: n }, (_, k) => Math.min(t1, t0 + (k + 1) * stepMs)),
    price,
    cvd: d.map((x) => {
      let s = 0;
      return Array.from(x, (v) => (s += v));
    }),
  };
}

export interface TapeBin {
  t: number;
  buy: number;
  sell: number;
  n: number;
}

/** volume per window of `winMs`, on a fixed clock grid so bins do not change while time passes; the last bin is still filling */
export function tapeSpeed(store: TradeStore, t0: number, t1: number, winMs: number): TapeBin[] {
  const first = Math.floor(t0 / winMs),
    n = Math.floor(t1 / winMs) - first + 1;
  const out: TapeBin[] = Array.from({ length: n }, (_, k) => ({ t: (first + k) * winMs, buy: 0, sell: 0, n: 0 }));
  for (let k = store.lowerBound(first * winMs); k < store.length; k++) {
    const i = store.idx(k);
    if (store.ts[i] > t1) break;
    const b = out[Math.floor(store.ts[i] / winMs) - first];
    b.n++;
    if (store.side[i] > 0) b.buy += store.size[i];
    else b.sell += store.size[i];
  }
  return out;
}

export interface FreqRow {
  from: number;
  to: number;
  n: number;
  up: number;
}

/**
 * How often values fall into `bins` equal ranges between their 1st and 99th percentile; the first and
 * last rows also hold everything beyond. `up` counts those flagged up (closing above the open, say).
 */
export function frequency(values: number[], up: boolean[], bins: number): FreqRow[] {
  const ok = values.map((v, i) => [v, up[i]] as const).filter(([v]) => isFinite(v));
  if (!ok.length) return [];
  const sorted = ok.map(([v]) => v).sort((a, b) => a - b);
  const n = sorted.length,
    cut = Math.floor(n * 0.01);
  const lo = sorted[cut],
    hi = sorted[n - 1 - cut];
  const w = (hi - lo) / bins || 1;
  const rows = Array.from({ length: hi > lo ? bins : 1 }, (_, i) => ({ from: lo + i * w, to: lo + (i + 1) * w, n: 0, up: 0 }));
  for (const [v, u] of ok) {
    const r = rows[Math.max(0, Math.min(rows.length - 1, Math.floor((v - lo) / w)))];
    r.n++;
    if (u) r.up++;
  }
  rows[0].from = sorted[0];
  rows[rows.length - 1].to = sorted[n - 1];
  return rows;
}
