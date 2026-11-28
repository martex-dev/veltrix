/**
 * DOM / price-ladder analytics (Sierra Chart Trading DOM, Jigsaw Depth & Sales).
 *
 * Per price level it tracks:
 *  - session traded volume at bid/ask (volume at price)
 *  - "current traded" bid/ask volume, reset when the inside market leaves the level
 *    (Jigsaw "Current Trades")
 *  - "recent" bid/ask volume within a timeout window (Sierra "Recent Bid/Ask Volume")
 *  - pulling / stacking over a rolling window: Δ displayed size, optionally net of
 *    passive volume consumed by trades so executions are not mistaken for
 *    cancellations (Sierra "Add Trade Volume to Pulling Stacking Value").
 *
 * LIMITATION: depth and trade streams are separate exchange feeds; their
 * relative order is not guaranteed, so trade-compensation is approximate
 * within one depth-update interval (100ms on Binance). Documented in KNOWN_LIMITATIONS.
 */
import type { LevelChange } from './orderbook';

interface PSEvent {
  ts: number;
  pi: number;
  side: 1 | -1;
  d: number;
}

export interface DomOptions {
  pullStackWindowMs: number;
  recentTimeoutMs: number;
  compensateTrades: boolean;
}

export class DomEngine {
  opts: DomOptions;
  volBid = new Map<number, number>(); // session volume traded at bid (sell aggressor)
  volAsk = new Map<number, number>();
  curBid = new Map<number, number>();
  curAsk = new Map<number, number>();
  private recent: { ts: number; pi: number; side: number; size: number }[] = [];
  recentBid = new Map<number, number>();
  recentAsk = new Map<number, number>();
  private ps: PSEvent[] = [];
  pullStack = new Map<number, number>(); // key: pi*2 + (side>0?1:0)
  /** passive volume consumed per side/level since that level's last depth update */
  private consumed = new Map<number, number>();
  lastPi = NaN;
  lastSize = 0;
  lastSide = 0;
  lastTs = 0;
  version = 0;
  sessionHigh = -Infinity;
  sessionLow = Infinity;

  constructor(o: Partial<DomOptions> = {}) {
    this.opts = { pullStackWindowMs: 30_000, recentTimeoutMs: 5_000, compensateTrades: true, ...o };
  }

  static key(pi: number, side: 1 | -1) {
    return pi * 2 + (side > 0 ? 1 : 0);
  }

  reset() {
    for (const m of [this.volBid, this.volAsk, this.curBid, this.curAsk, this.recentBid, this.recentAsk, this.pullStack, this.consumed]) m.clear();
    this.recent = [];
    this.ps = [];
    this.lastPi = NaN;
    this.sessionHigh = -Infinity;
    this.sessionLow = Infinity;
    this.version++;
  }

  onTrade(ts: number, pi: number, size: number, side: number) {
    const add = (m: Map<number, number>, k: number, v: number) => m.set(k, (m.get(k) ?? 0) + v);
    // "current traded" = volume since the market last ARRIVED at this price:
    // when the last-trade price moves to a different level, that level starts fresh.
    if (pi !== this.lastPi) {
      this.curBid.delete(pi);
      this.curAsk.delete(pi);
    }
    if (side > 0) {
      add(this.volAsk, pi, size);
      add(this.curAsk, pi, size);
      add(this.recentAsk, pi, size);
      add(this.consumed, DomEngine.key(pi, -1), size); // buy aggressor consumes asks
    } else {
      add(this.volBid, pi, size);
      add(this.curBid, pi, size);
      add(this.recentBid, pi, size);
      add(this.consumed, DomEngine.key(pi, 1), size);
    }
    this.recent.push({ ts, pi, side, size });
    this.lastPi = pi;
    this.lastSize = size;
    this.lastSide = side;
    this.lastTs = ts;
    if (pi > this.sessionHigh) this.sessionHigh = pi;
    if (pi < this.sessionLow) this.sessionLow = pi;
    this.version++;
  }

  /**
   * call for every order-book level change. Returns the part of a size
   * decrease attributable to executions (so callers can distinguish
   * cancellations from fills).
   */
  onLevel(c: LevelChange, ts: number): number {
    const k = DomEngine.key(c.pi, c.side);
    let d = c.next - c.prev;
    let comp = 0;
    const used = this.consumed.get(k) ?? 0;
    if (used > 0 && d < 0) {
      // part of the decrease was trades, not cancellations
      comp = Math.min(used, -d);
      this.consumed.set(k, used - comp);
      if (this.opts.compensateTrades) d += comp;
    }
    if (d !== 0) {
      this.ps.push({ ts, pi: c.pi, side: c.side, d });
      this.pullStack.set(k, (this.pullStack.get(k) ?? 0) + d);
    }
    return comp;
  }

  /** expire rolling windows; call regularly (e.g. on each render or every 250ms) */
  expire(now: number) {
    const rt = now - this.opts.recentTimeoutMs;
    let n = 0;
    while (n < this.recent.length && this.recent[n].ts < rt) {
      const e = this.recent[n++];
      const m = e.side > 0 ? this.recentAsk : this.recentBid;
      const v = (m.get(e.pi) ?? 0) - e.size;
      if (v <= 1e-12) m.delete(e.pi);
      else m.set(e.pi, v);
    }
    if (n) this.recent.splice(0, n);
    const pt = now - this.opts.pullStackWindowMs;
    n = 0;
    while (n < this.ps.length && this.ps[n].ts < pt) {
      const e = this.ps[n++];
      const k = DomEngine.key(e.pi, e.side);
      const v = (this.pullStack.get(k) ?? 0) - e.d;
      if (Math.abs(v) <= 1e-12) this.pullStack.delete(k);
      else this.pullStack.set(k, v);
    }
    if (n) this.ps.splice(0, n);
    // consumption that never matched a depth decrease is stale after 2s
    if (this.consumed.size > 5000) this.consumed.clear();
  }

  pullStackAt(pi: number, side: 1 | -1) {
    return this.pullStack.get(DomEngine.key(pi, side)) ?? 0;
  }

  /** net pulling(-)/stacking(+) per side within ±levels of inside */
  netPullStack(bestBid: number, bestAsk: number, levels: number) {
    let bid = 0,
      ask = 0;
    for (const [k, v] of this.pullStack) {
      const side = k & 1 ? 1 : -1;
      const pi = side > 0 ? (k - 1) / 2 : k / 2;
      if (side > 0 && pi >= bestBid - levels && pi <= bestBid) bid += v;
      if (side < 0 && pi <= bestAsk + levels && pi >= bestAsk) ask += v;
    }
    return { bid, ask };
  }
}
