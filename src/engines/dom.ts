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
import { topLevels } from './orderbook';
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
  /** Jigsaw "Clear Trades Timer": a price that returns within this many ms keeps its current trades */
  clearTradesMs: number;
  /** snapshot = change since the inside last moved; 'delta' nets out executions, 'raw' does not */
  snapshotMode: 'delta' | 'raw';
  /** LTQ: accumulate consecutive trades at the same price (true) or show each print (false) */
  ltqAccumulate: boolean;
}

export interface PowerMeters {
  /** volume that hit the offer (buy market orders) vs hit the bid, since the last meter reset */
  tradesBuy: number;
  tradesSell: number;
  /** resting size in the first N levels */
  depthBid: number;
  depthAsk: number;
  /** Jigsaw snapshot meter: adds to bids + pulls from offers (bullish) vs pulls from bids + adds to offers (bearish) */
  snapBull: number;
  snapBear: number;
}

/** a trade explains a size decrease at its level for this long */
const CONSUMED_MS = 2000;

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
  private consumedAt = new Map<number, number>();
  lastPi = NaN;
  lastSize = 0;
  lastSide = 0;
  lastTs = 0;
  version = 0;
  sessionHigh = -Infinity;
  sessionLow = Infinity;
  /** last trade time per price (clear-trades timer; newest price of a compressed row) */
  lastAt = new Map<number, number>();
  /** Snapshot column (Jigsaw) / Quotes Delta (Bookmap): change per level since the inside last moved */
  snapshot = new Map<number, number>(); // key: pi*2 + side
  private insideBid = NaN;
  private insideAsk = NaN;
  /** last traded quantity per price */
  ltq = new Map<number, { qty: number; side: number }>();
  /** number of trades per price (session) — Bookmap STC */
  tradeCount = new Map<number, number>();
  meterTrades = { buy: 0, sell: 0 };

  constructor(o: Partial<DomOptions> = {}) {
    this.opts = { pullStackWindowMs: 30_000, recentTimeoutMs: 5_000, compensateTrades: true, clearTradesMs: 2500, snapshotMode: 'delta', ltqAccumulate: true, ...o };
  }

  static key(pi: number, side: 1 | -1) {
    return pi * 2 + (side > 0 ? 1 : 0);
  }

  reset() {
    for (const m of [this.volBid, this.volAsk, this.curBid, this.curAsk, this.recentBid, this.recentAsk, this.pullStack, this.consumed, this.consumedAt, this.lastAt, this.snapshot, this.ltq, this.tradeCount] as Map<number, any>[]) m.clear();
    this.insideBid = this.insideAsk = NaN;
    this.meterTrades = { buy: 0, sell: 0 };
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
    // Jigsaw Clear Trades Timer: returning within clearTradesMs keeps the count
    if (pi !== this.lastPi && ts - (this.lastAt.get(pi) ?? -Infinity) > this.opts.clearTradesMs) {
      this.curBid.delete(pi);
      this.curAsk.delete(pi);
    }
    this.lastAt.set(pi, ts);
    const ck = DomEngine.key(pi, side > 0 ? -1 : 1);
    if (ts - (this.consumedAt.get(ck) ?? ts) > CONSUMED_MS) this.consumed.delete(ck);
    this.consumedAt.set(ck, ts);
    // LTQ
    const prevL = this.ltq.get(pi);
    this.ltq.set(pi, this.opts.ltqAccumulate && pi === this.lastPi && prevL ? { qty: prevL.qty + size, side } : { qty: size, side });
    this.tradeCount.set(pi, (this.tradeCount.get(pi) ?? 0) + 1);
    if (side > 0) this.meterTrades.buy += size;
    else this.meterTrades.sell += size;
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
    // a trade never followed by a decrease (the level was refilled at once) must not explain a much later cancellation
    if (ts - (this.consumedAt.get(k) ?? ts) > CONSUMED_MS) this.consumed.delete(k);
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
    // snapshot accumulates since the inside last moved (delta mode nets executions out)
    const sd = this.opts.snapshotMode === 'delta' ? (this.opts.compensateTrades ? d : d + comp) : c.next - c.prev;
    if (sd !== 0) this.snapshot.set(k, (this.snapshot.get(k) ?? 0) + sd);
    return comp;
  }

  /** call after each book update: the snapshot restarts whenever the inside bid or ask moves */
  onInside(bestBid: number, bestAsk: number) {
    if (bestBid !== this.insideBid || bestAsk !== this.insideAsk) {
      if (!isNaN(this.insideBid)) this.snapshot.clear();
      this.insideBid = bestBid;
      this.insideAsk = bestAsk;
    }
  }

  snapshotAt(pi: number, side: 1 | -1) {
    return this.snapshot.get(DomEngine.key(pi, side)) ?? 0;
  }

  /** Jigsaw clear buttons: all current trades, or only prices above the ask / below the bid */
  clearCurrent(scope: 'all' | 'above' | 'below', bestBid: number, bestAsk: number) {
    for (const m of [this.curBid, this.curAsk])
      for (const pi of [...m.keys()]) if (scope === 'all' || (scope === 'above' && pi > bestAsk) || (scope === 'below' && pi < bestBid)) m.delete(pi);
    this.version++;
  }

  resetMeters() {
    this.meterTrades = { buy: 0, sell: 0 };
    this.version++;
  }

  /** the three Jigsaw power meters over `levels` levels from the inside */
  powerMeters(book: { bids: Map<number, number>; asks: Map<number, number>; bestBid: number; bestAsk: number }, levels = 5): PowerMeters {
    let depthBid = 0,
      depthAsk = 0,
      snapBull = 0,
      snapBear = 0;
    for (const [, q] of topLevels(book.bids, 1, levels, book.bestBid)) depthBid += q;
    for (const [, q] of topLevels(book.asks, -1, levels, book.bestAsk)) depthAsk += q;
    for (let i = 0; i < levels; i++) {
      const b = this.snapshotAt(book.bestBid - i, 1),
        a = this.snapshotAt(book.bestAsk + i, -1);
      if (b > 0) snapBull += b;
      else snapBear += -b; // pulled bids are bearish
      if (a < 0) snapBull += -a; // pulled offers are bullish
      else snapBear += a;
    }
    return { tradesBuy: this.meterTrades.buy, tradesSell: this.meterTrades.sell, depthBid, depthAsk, snapBull, snapBear };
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
    if (this.consumed.size > 5000) (this.consumed.clear(), this.consumedAt.clear());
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

/**
 * Bookmap DOM Pro "Range Size (in Ticks)" split volume profile (VPS / VPB / VPD): volume sold and
 * bought at each price since the last reset; it resets to zero as soon as the price range since
 * the reset would exceed `rangeTicks` (0 = never resets, i.e. a session profile).
 */
export class RangeProfile {
  sell = new Map<number, number>();
  buy = new Map<number, number>();
  hi = -Infinity;
  lo = Infinity;
  resets = 0;
  since = NaN;
  constructor(public rangeTicks: number) {}
  add(ts: number, pi: number, size: number, side: 1 | -1) {
    if (this.rangeTicks > 0 && isFinite(this.hi) && Math.max(this.hi, pi) - Math.min(this.lo, pi) > this.rangeTicks) {
      this.sell.clear();
      this.buy.clear();
      this.hi = -Infinity;
      this.lo = Infinity;
      this.resets++;
    }
    if (!isFinite(this.hi)) this.since = ts;
    this.hi = Math.max(this.hi, pi);
    this.lo = Math.min(this.lo, pi);
    const m = side > 0 ? this.buy : this.sell;
    m.set(pi, (m.get(pi) ?? 0) + size);
  }
}
