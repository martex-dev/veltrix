/**
 * Heatmap tools after Bookmap's public descriptions: anchored VWAP lines, the events list of a
 * dragged region, and the correlation overlay of a second instrument.
 */
import type { HeatmapHistory } from './heatmap';
import { VwapCalc, type VwapPoint } from './profile';
import type { TradeStore } from './tradeStore';

/**
 * VWAP and volume-weighted σ from an anchor time, kept incrementally: every trade is read once.
 * One point per `stepMs`, holding the value after the last trade of that step.
 */
export class AnchoredVwap {
  pts: VwapPoint[] = [];
  /** time of the first trade used; later than the anchor when the loaded trades do not reach back to it */
  from = NaN;
  private calc = new VwapCalc();
  private store: TradeStore | null = null;
  private done = 0;
  private anchor = NaN;

  constructor(public stepMs = 1000) {}

  update(store: TradeStore, anchor: number): VwapPoint[] {
    if (store !== this.store || anchor !== this.anchor || store.total < this.done) {
      this.store = store;
      this.anchor = anchor;
      this.pts = [];
      this.calc.reset();
      this.from = NaN;
      this.done = store.total - store.length + store.lowerBound(anchor);
    }
    const base = store.total - store.length;
    for (let a = Math.max(this.done, base); a < store.total; a++) {
      const i = store.idx(a - base);
      const t = store.ts[i];
      if (!(this.from <= t)) this.from = t;
      this.calc.add(store.price[i], store.size[i]);
      const p = { t, vwap: this.calc.vwap, sd: this.calc.sd };
      const last = this.pts[this.pts.length - 1];
      if (last && Math.floor(last.t / this.stepMs) === Math.floor(t / this.stepMs)) this.pts[this.pts.length - 1] = p;
      else this.pts.push(p);
    }
    this.done = store.total;
    return this.pts;
  }
}

export interface RegionEvent {
  t: number;
  kind: 'trade' | 'depth';
  side: 'buy' | 'sell' | 'bid' | 'ask';
  price: number;
  /** trade size, or the resting size after the change */
  size: number;
  /** depth: change against the previous sample */
  change?: number;
}

/**
 * Everything that happened inside a box of time × price, oldest first: each trade, and each change
 * of resting size between two book samples (a sample every few hundred ms, so several changes inside
 * one interval show as their net; trades are exact).
 */
export function regionEvents(store: TradeStore, hm: HeatmapHistory, tick: number, t0: number, t1: number, loPi: number, hiPi: number, max = 2000): { events: RegionEvent[]; truncated: boolean } {
  const ev: RegionEvent[] = [];
  let truncated = false;
  for (let k = store.lowerBound(t0); k < store.length; k++) {
    const i = store.idx(k);
    if (store.ts[i] > t1) break;
    const pi = Math.round(store.price[i] / tick);
    if (pi < loPi || pi > hiPi) continue;
    if (ev.length >= max) {
      truncated = true;
      break;
    }
    ev.push({ t: store.ts[i], kind: 'trade', side: store.side[i] > 0 ? 'buy' : 'sell', price: store.price[i], size: store.size[i] });
  }
  const bt = hm.opts.bucketTicks;
  const r0 = Math.floor(loPi / bt),
    r1 = Math.floor(hiPi / bt);
  const nTr = ev.length;
  let prev: Map<number, number> | null = null; // signed size per row: + bid, − ask
  for (let i = Math.max(0, hm.lowerBound(t0) - 1); i < hm.length && hm.tsAt(i) <= t1; i++) {
    const c = hm.col(i);
    const cur = new Map<number, number>();
    for (let j = 0; j < c.rows.length; j++) if (c.rows[j] >= r0 && c.rows[j] <= r1) cur.set(c.rows[j], c.bid[j] - c.ask[j]);
    if (prev && c.ts >= t0)
      for (const r of new Set([...prev.keys(), ...cur.keys()])) {
        const a = prev.get(r) ?? 0,
          b = cur.get(r) ?? 0;
        if (a === b) continue;
        if (ev.length - nTr >= max) {
          truncated = true;
          break;
        }
        const side = b > 0 || (b === 0 && a > 0) ? 'bid' : 'ask';
        ev.push({ t: c.ts, kind: 'depth', side, price: r * bt * tick, size: Math.abs(b), change: Math.sign(a) === -Math.sign(b) ? Math.abs(b) : Math.abs(b) - Math.abs(a) });
      }
    prev = cur;
  }
  ev.sort((a, b) => a.t - b.t);
  return { events: ev, truncated };
}

/** mid price (in price units) of the recorded book, at most one point per `stepMs` */
export function midSeries(hm: HeatmapHistory, tick: number, t0: number, t1: number, stepMs: number): { t: number[]; p: number[] } {
  const t: number[] = [],
    p: number[] = [];
  let slot = NaN;
  for (let i = hm.lowerBound(t0); i < hm.length; i++) {
    const m = hm.meta(i);
    if (m.ts > t1) break;
    const s = Math.floor(m.ts / stepMs);
    if (s === slot || !isFinite(m.bestBid) || !isFinite(m.bestAsk)) continue;
    slot = s;
    t.push(m.ts);
    p.push(((m.bestBid + m.bestAsk) / 2) * tick);
  }
  return { t, p };
}

/** correlation of the changes of two sampled series over the slots of `stepMs` that both have */
export function changeCorrelation(a: { t: number[]; p: number[] }, b: { t: number[]; p: number[] }, stepMs: number): { r: number; n: number } {
  const mb = new Map<number, number>();
  b.t.forEach((t, i) => mb.set(Math.floor(t / stepMs), b.p[i]));
  let pa = NaN,
    pb = NaN,
    n = 0,
    sx = 0,
    sy = 0,
    sxx = 0,
    syy = 0,
    sxy = 0;
  for (let i = 0; i < a.t.length; i++) {
    const q = mb.get(Math.floor(a.t[i] / stepMs));
    if (q === undefined) continue;
    if (isFinite(pa)) {
      const x = Math.log(a.p[i] / pa),
        y = Math.log(q / pb);
      n++;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
    }
    pa = a.p[i];
    pb = q;
  }
  const d = Math.sqrt((sxx - (sx * sx) / n) * (syy - (sy * sy) / n));
  return { r: n > 2 && d > 0 ? (sxy - (sx * sy) / n) / d : NaN, n };
}

/** price with the largest volume between two times (rows of `step` price units); NaN without trades */
export function pocOf(store: TradeStore, t0: number, t1: number, step: number): number {
  const m = new Map<number, number>();
  let best = NaN,
    bv = 0;
  for (let k = store.lowerBound(t0); k < store.length; k++) {
    const i = store.idx(k);
    if (store.ts[i] > t1) break;
    const r = Math.round(store.price[i] / step);
    const v = (m.get(r) ?? 0) + store.size[i];
    m.set(r, v);
    if (v > bv) ((bv = v), (best = r));
  }
  return best * step;
}

/** a mark that may stand for several events lying on top of each other */
export interface Mark<K extends string = string> {
  x: number;
  y: number;
  kind: K;
  side: string;
  size: number;
  n: number;
}

/**
 * Join marks of the same kind and side that would overlap (same cell of `cw` × `ch` pixels): one mark
 * at the largest of them, with the number it stands for. `limit` keeps only the largest of a kind.
 */
export function declutter<K extends string>(marks: Omit<Mark<K>, 'n'>[], cw: number, ch: number, limit: Partial<Record<K, number>> = {}): Mark<K>[] {
  const cells = new Map<string, Mark<K> & { top: number }>();
  for (const m of marks) {
    const key = `${m.kind}|${m.side}|${Math.floor(m.x / cw)}|${Math.floor(m.y / ch)}`;
    const c = cells.get(key);
    if (!c) cells.set(key, { ...m, n: 1, top: m.size });
    else {
      c.n++;
      c.size += m.size;
      if (m.size > c.top) ((c.top = m.size), (c.x = m.x), (c.y = m.y));
    }
  }
  const out = [...cells.values()].sort((a, b) => b.size - a.size);
  const seen: Record<string, number> = {};
  return out.filter((m) => (seen[m.kind] = (seen[m.kind] ?? 0) + 1) <= (limit[m.kind] ?? Infinity)).map(({ top: _top, ...m }) => m);
}

/** shortest of the given time spans that shows all of the recording, so that a fresh chart is not mostly empty */
export function autoSpan(recorded: number, steps = [60_000, 120_000, 180_000, 300_000]): number {
  return steps.find((s) => recorded <= s * 0.85) ?? steps[steps.length - 1];
}
