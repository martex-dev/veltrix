/** Candles built from recorded trades and extended trade by trade. */
import type { TradeStore } from './tradeStore';

export interface TradeCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

const LENS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 900].map((s) => s * 1000);
/** bar length that gives about sixty bars in `span` */
export const candleLen = (span: number) => LENS.find((x) => span / x <= 80) ?? LENS[LENS.length - 1];

export class TradeCandles {
  private store: unknown = null;
  private ms = 0;
  private first = NaN;
  private bars: TradeCandle[] = [];

  /** only the trades since the last call are read, unless older ones were loaded meanwhile */
  update(store: TradeStore, ms: number): TradeCandle[] {
    if (store !== this.store || ms !== this.ms || (store.length > 0 && store.firstTs() < this.first) || store.length === 0 || (this.bars.length && store.lastTs < this.bars[this.bars.length - 1].t)) {
      this.store = store;
      this.ms = ms;
      this.bars = [];
    }
    this.first = store.length ? store.firstTs() : NaN;
    const last = this.bars.pop();
    let b: TradeCandle | null = null;
    for (let k = last ? store.lowerBound(last.t) : 0; k < store.length; k++) {
      const i = store.idx(k),
        t = Math.floor(store.ts[i] / ms) * ms,
        p = store.price[i];
      if (!b || t > b.t) this.bars.push((b = { t, o: p, h: p, l: p, c: p }));
      else {
        if (p > b.h) b.h = p;
        if (p < b.l) b.l = p;
        b.c = p;
      }
    }
    while (this.bars.length && this.bars[0].t + ms <= this.first) this.bars.shift();
    return this.bars;
  }
}
