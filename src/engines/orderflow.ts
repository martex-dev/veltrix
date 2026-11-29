/**
 * Order-flow event detectors.
 *
 * Every detector below describes OBSERVABLE behaviour. Where an inference is
 * made (iceberg, absorption) it is explicitly typed `heuristic` and carries
 * the evidence used. Veltrix never labels behaviour as spoofing or manipulation.
 */
import type { OrderBook, LevelChange } from './orderbook';
import type { Print } from './tape';

export type FlowEventKind = 'large-trade' | 'sweep' | 'iceberg' | 'liquidity-pulled' | 'liquidity-added' | 'absorption' | 'stacked-imbalance' | 'obi' | 'large-order-fill' | 'stop-run';

export interface FlowEvent {
  id: number;
  ts: number;
  kind: FlowEventKind;
  side: 'buy' | 'sell' | 'bid' | 'ask';
  price: number;
  size: number;
  /** 'observed' = directly in exchange data; 'heuristic' = inferred */
  certainty: 'observed' | 'heuristic';
  detail: string;
  /** stop-run: volume of the sweep that started it (size = ticks moved) */
  vol?: number;
}

let EID = 1;

/**
 * Order-book imbalance with geometric distance weighting (Bookmap OBI):
 *   OBI = (Σw·bid − Σw·ask) / (Σw·bid + Σw·ask),  w = 0.5^(distance/halfLife)
 */
export function orderBookImbalance(book: OrderBook, levels: number, halfLife = 0): number {
  let b = 0,
    a = 0;
  const bids = book.top(1, levels),
    asks = book.top(-1, levels);
  for (const [pi, q] of bids) b += q * (halfLife > 0 ? Math.pow(0.5, (book.bestBid - pi) / halfLife) : 1);
  for (const [pi, q] of asks) a += q * (halfLife > 0 ? Math.pow(0.5, (pi - book.bestAsk) / halfLife) : 1);
  return b + a > 0 ? (b - a) / (b + a) : 0;
}

/** near vs far liquidity sentiment (Veltrix's transparent take on DeepDom's meters) */
export function liquiditySentiment(book: OrderBook, nearTicks: number, farTicks: number) {
  let nb = 0,
    na = 0,
    fb = 0,
    fa = 0;
  for (const [pi, q] of book.bids) {
    const d = book.bestBid - pi;
    if (d <= nearTicks) nb += q;
    else if (d <= farTicks) fb += q;
  }
  for (const [pi, q] of book.asks) {
    const d = pi - book.bestAsk;
    if (d <= nearTicks) na += q;
    else if (d <= farTicks) fa += q;
  }
  const r = (x: number, y: number) => (x + y > 0 ? (x - y) / (x + y) : 0);
  return { near: r(nb, na), far: r(fb, fa), nearBid: nb, nearAsk: na, farBid: fb, farAsk: fa };
}

export interface DetectorOptions {
  largeTradeMin: number; // base units; 0 = auto (percentile)
  largeTradePct: number; // e.g. 0.995
  sweepLevels: number; // min levels for a sweep
  icebergMult: number; // executed / visible ratio at a level to flag an iceberg candidate
  icebergWindowMs: number;
  wallMult: number; // level size vs median to count as a large resting order
  wallNearTicks: number;
  /** stop-run heuristic: continuation after a sweep */
  stopRunWindowMs: number;
  stopRunTicks: number;
  /** Bookmap "Resistance"-style refill detection: a size increase this soon after an execution counts as a refill */
  refillMs: number;
  refillCount: number;
}

export class FlowDetector {
  opts: DetectorOptions;
  events: FlowEvent[] = [];
  version = 0;
  private lvl = new Map<number, { firstSeen: number; maxSize: number; executed: number; windowStart: number; startSize: number; refills: number }>();
  private medianCache = { ts: 0, v: 0 };

  constructor(o: Partial<DetectorOptions> = {}) {
    this.opts = { largeTradeMin: 0, largeTradePct: 0.995, sweepLevels: 3, icebergMult: 2.5, icebergWindowMs: 10_000, wallMult: 8, wallNearTicks: 20, stopRunWindowMs: 5000, stopRunTicks: 10, refillMs: 300, refillCount: 3, ...o };
  }

  private sweeps: { ts: number; side: 'buy' | 'sell'; price: number; levels: number; vol: number }[] = [];
  /** last passive execution time and refill counter per level (key pi*2+side) */
  private lastExec = new Map<number, number>();
  private refills = new Map<number, { n: number; since: number; exec: number }>();

  /** record an externally observed event (e.g. venue order-level fills) */
  observe(e: Omit<FlowEvent, 'id'>) {
    this.push(e);
  }

  private push(e: Omit<FlowEvent, 'id'>) {
    this.events.push({ ...e, id: EID++ });
    if (this.events.length > 2000) this.events.splice(0, 500);
    this.version++;
    this.listeners.forEach((f) => f(this.events[this.events.length - 1]));
  }

  /**
   * ICEBERG HEURISTIC (Bookmap "Resistance" algorithm for MBP data): when size at a
   * passive level INCREASES within refillMs of an execution there, count a refill.
   * refillCount refills within icebergWindowMs → iceberg candidate. Fast re-quoting by
   * market makers produces the same pattern, hence 'heuristic'.
   */
  private checkRefill(c: LevelChange, ts: number, book: OrderBook) {
    if (c.next <= c.prev) return;
    const k = c.pi * 2 + (c.side > 0 ? 1 : 0);
    const le = this.lastExec.get(k);
    if (le === undefined || ts - le > this.opts.refillMs) return;
    let rf = this.refills.get(k);
    if (!rf || ts - rf.since > this.opts.icebergWindowMs) {
      rf = { n: 0, since: ts, exec: 0 };
      this.refills.set(k, rf);
    }
    rf.n++;
    if (rf.n >= this.opts.refillCount) {
      this.push({ ts, kind: 'iceberg', side: c.side > 0 ? 'bid' : 'ask', price: c.pi * book.tick, size: rf.exec, certainty: 'heuristic', detail: `level refilled ${rf.n}× within ${this.opts.refillMs} ms of executions (${rf.exec.toFixed(3)} executed) — refill pattern` });
      this.refills.delete(k);
    }
    if (this.refills.size > 5000) this.refills.clear();
  }

  /** clear all detector state (listeners are kept) */
  reset() {
    this.events = [];
    this.lvl.clear();
    this.sweeps = [];
    this.lastExec.clear();
    this.refills.clear();
    this.medianCache = { ts: 0, v: 0 };
    this.version++;
  }

  private listeners = new Set<(e: FlowEvent) => void>();
  onEvent(f: (e: FlowEvent) => void) {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  /** evaluate a completed (reconstructed) print */
  onPrint(p: Print, threshold: number) {
    const th = this.opts.largeTradeMin > 0 ? this.opts.largeTradeMin : threshold;
    if (p.size >= th && isFinite(th))
      this.push({ ts: p.ts, kind: 'large-trade', side: p.side, price: p.price, size: p.size, certainty: 'observed', detail: `${p.fills} fills · $${Math.round(p.notional).toLocaleString()}` });
    if (p.levels >= this.opts.sweepLevels) {
      const end = p.side === 'buy' ? p.pHi : p.pLo;
      this.push({ ts: p.ts, kind: 'sweep', side: p.side, price: end, size: p.size, certainty: 'observed', detail: `swept ${p.levels} levels ${p.pLo}→${p.pHi} in one match` });
      this.sweeps.push({ ts: p.ts, side: p.side, price: end, levels: p.levels, vol: p.size });
      if (this.sweeps.length > 50) this.sweeps.shift();
    }
  }

  /**
   * STOP-RUN HEURISTIC: a sweep followed, within stopRunWindowMs, by further
   * same-direction trading at least stopRunTicks beyond the sweep's end —
   * consistent with resting stop orders being triggered in cascade. Observable
   * price behaviour only; the stops themselves are not visible on MBP data.
   */
  onTrade(ts: number, price: number, tick: number) {
    if (!this.sweeps.length) return;
    const keep: typeof this.sweeps = [];
    for (const s of this.sweeps) {
      if (ts - s.ts > this.opts.stopRunWindowMs) continue;
      const moved = s.side === 'buy' ? (price - s.price) / tick : (s.price - price) / tick;
      if (moved >= this.opts.stopRunTicks) {
        this.push({ ts, kind: 'stop-run', side: s.side, price, size: moved, vol: s.vol, certainty: 'heuristic', detail: `${s.levels}-level ${s.side} sweep at ${s.price} extended ${moved.toFixed(0)} ticks within ${((ts - s.ts) / 1000).toFixed(1)} s (stops likely triggered)` });
      } else keep.push(s);
    }
    this.sweeps = keep;
  }

  /** passive execution at a level (for iceberg detection) */
  onTradeAtLevel(ts: number, pi: number, price: number, size: number, side: 'buy' | 'sell', book: OrderBook) {
    // a sell aggressor executes against bids at pi
    const passive: 1 | -1 = side === 'sell' ? 1 : -1;
    const k = pi * 2 + (passive > 0 ? 1 : 0);
    let s = this.lvl.get(k);
    const vis = book.size(passive, pi);
    if (!s || ts - s.windowStart > this.opts.icebergWindowMs) {
      s = { firstSeen: ts, maxSize: vis, executed: 0, windowStart: ts, startSize: vis + size, refills: 0 };
      this.lvl.set(k, s);
    }
    s.executed += size;
    this.lastExec.set(k, ts);
    const rf = this.refills.get(k);
    if (rf) rf.exec += size;
    // ICEBERG HEURISTIC: executed volume at a single passive level exceeds the visible
    // size at window start by icebergMult while the level is still standing.
    if (s.startSize > 0 && s.executed >= this.opts.icebergMult * s.startSize && vis > 0) {
      this.push({
        ts,
        kind: 'iceberg',
        side: passive > 0 ? 'bid' : 'ask',
        price,
        size: s.executed,
        certainty: 'heuristic',
        detail: `executed ${s.executed.toFixed(3)} vs ${s.startSize.toFixed(3)} visible; level still holds ${vis.toFixed(3)} (hidden/refilled liquidity likely)`,
      });
      s.windowStart = ts; // re-arm
      s.executed = 0;
      s.startSize = vis;
    }
    if (this.lvl.size > 20000) this.lvl.clear();
  }

  private median(book: OrderBook, ts: number) {
    if (ts - this.medianCache.ts < 2000 && this.medianCache.v > 0) return this.medianCache.v;
    const arr = [...book.top(1, 100), ...book.top(-1, 100)].map((x) => x[1]).sort((a, b) => a - b);
    this.medianCache = { ts, v: arr.length ? arr[arr.length >> 1] : 0 };
    return this.medianCache.v;
  }

  /**
   * Large resting liquidity appearing or disappearing near the inside.
   * "liquidity-pulled" means a large level shrank without matching executions —
   * an observable cancellation. No intent is inferred.
   */
  onLevel(c: LevelChange, ts: number, book: OrderBook, executedAtLevel: number) {
    this.checkRefill(c, ts, book);
    const med = this.median(book, ts);
    if (med <= 0) return;
    const dist = c.side > 0 ? book.bestBid - c.pi : c.pi - book.bestAsk;
    if (dist < 0 || dist > this.opts.wallNearTicks) return;
    const big = this.opts.wallMult * med;
    const delta = c.next - c.prev;
    const price = c.pi * book.tick;
    if (c.prev >= big && delta < 0 && -delta - executedAtLevel >= big * 0.75)
      this.push({ ts, kind: 'liquidity-pulled', side: c.side > 0 ? 'bid' : 'ask', price, size: -delta - executedAtLevel, certainty: 'observed', detail: `${(-delta).toFixed(3)} removed ${dist} ticks from inside, ${executedAtLevel.toFixed(3)} executed` });
    else if (delta >= big)
      this.push({ ts, kind: 'liquidity-added', side: c.side > 0 ? 'bid' : 'ask', price, size: delta, certainty: 'observed', detail: `+${delta.toFixed(3)} added ${dist} ticks from inside (${(delta / med).toFixed(0)}× median level)` });
  }
}
