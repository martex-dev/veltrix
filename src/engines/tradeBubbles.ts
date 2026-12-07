/**
 * Trade bubbles and the volume strip of the heatmap, kept incrementally.
 *
 * Trades are grouped into time slices on an ABSOLUTE grid (slice n covers [n, n+1) × sliceMs since the
 * epoch), so a bubble never changes its members while the view scrolls and each trade is read once —
 * not once per frame, which made the draw cost follow the number of trades in view.
 */
import type { TradeStore } from './tradeStore';

export interface Bubble {
  buy: number;
  sell: number;
  v: number;
  /** Σ price index × size: the VWAP row is pv / v */
  pv: number;
}
export interface Slice {
  buy: number;
  sell: number;
  bubbles: Map<number, Bubble>;
}
export interface BubbleView {
  store: TradeStore;
  t0: number;
  t1: number;
  sliceMs: number;
  tick: number;
  /** price indices per bubble row; 0 = one bubble per trade, null = no bubbles (volume only) */
  rowPi: number | null;
  minSize: number;
}

export class TradeBubbles {
  slices = new Map<number, Slice>();
  /** trades read since the last rebuild (for tests) */
  read = 0;
  private key = '';
  private store: TradeStore | null = null;
  private done = 0; // absolute number of the next trade to read
  private from = 0; // first slice held

  update(v: BubbleView): void {
    const { store: st, sliceMs } = v;
    const key = `${sliceMs}|${v.tick}|${v.rowPi}|${v.minSize}`;
    const first = Math.floor(v.t0 / sliceMs),
      count = Math.ceil((v.t1 - v.t0) / sliceMs);
    if (key !== this.key || st !== this.store || st.total < this.done) {
      this.key = key;
      this.store = st;
      this.slices.clear();
      this.read = 0;
      this.from = first;
      this.done = st.total - st.length + st.lowerBound(first * sliceMs - 1);
    } else if (first < this.from) {
      // scrolled back: read the trades before the first slice held (a jump far back starts over)
      if (this.from - first > 4 * count) {
        this.key = '';
        return this.update(v);
      }
      const old = this.from;
      this.from = first;
      const firstAbs = st.total - st.length;
      for (let k = st.lowerBound(first * sliceMs - 1); k < st.length && firstAbs + k < this.done; k++) {
        const i = st.idx(k);
        const s = Math.floor(st.ts[i] / sliceMs);
        if (s >= old) break;
        if (s >= first) this.add(v, s, i, firstAbs + k);
      }
    } else if (first - this.from > count) {
      for (const s of this.slices.keys()) if (s < first) this.slices.delete(s);
      this.from = first;
    }
    const base = st.total - st.length;
    for (let a = Math.max(this.done, base); a < st.total; a++) {
      const i = st.idx(a - base);
      const s = Math.floor(st.ts[i] / sliceMs);
      if (s >= this.from) this.add(v, s, i, a);
    }
    this.done = st.total;
  }

  private add(v: BubbleView, s: number, i: number, abs: number) {
    this.read++;
    const st = v.store;
    const size = st.size[i],
      buy = st.side[i] > 0;
    let sl = this.slices.get(s);
    if (!sl) this.slices.set(s, (sl = { buy: 0, sell: 0, bubbles: new Map() }));
    if (buy) sl.buy += size;
    else sl.sell += size;
    if (v.rowPi === null || size < v.minSize) return;
    const pi = st.price[i] / v.tick;
    const r = v.rowPi === 0 ? abs : Math.round(pi / v.rowPi);
    let b = sl.bubbles.get(r);
    if (!b) sl.bubbles.set(r, (b = { buy: 0, sell: 0, v: 0, pv: 0 }));
    if (buy) b.buy += size;
    else b.sell += size;
    b.v += size;
    b.pv += pi * size;
  }
}
