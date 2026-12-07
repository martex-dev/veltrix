/**
 * Paper-trading (SIMULATED) execution engine.
 *
 * Fill model:
 *  - MARKET orders walk the live L2 book level by level (real depth → realistic
 *    slippage and partial fills when depth is insufficient; remainder cancelled
 *    for IOC semantics or left working as a limit at the last level for 'market-limit').
 *  - LIMIT orders join the back of the queue: `queueAhead` = displayed size at
 *    the price when placed. Trades printing AT the price reduce queueAhead;
 *    once exhausted, further volume at the price fills the order (partial
 *    fills possible). Trades printing THROUGH the price fill it fully. This is
 *    the queue model used by Jigsaw/Sierra simulators. Cancellations ahead of
 *    us are not observable on MBP data, so the model is conservative.
 *  - STOP orders trigger on last trade price, then execute as market.
 *  - Brackets: TP/SL children are OCO and become active on parent fill.
 * Fees: maker / taker bps. Funding: perps pay/receive at funding times using
 * the live exchange funding rate.
 * Everything here is SIMULATED; no order ever reaches an exchange.
 */
import type { OrderBook } from '../engines/orderbook';

export type OrderType = 'market' | 'limit' | 'stop' | 'stop-limit';
export type OrdSide = 'buy' | 'sell';
export type OrdStatus = 'working' | 'partial' | 'filled' | 'cancelled' | 'rejected' | 'pending-trigger';

export interface PaperOrder {
  id: number;
  ts: number;
  symbol: string;
  side: OrdSide;
  type: OrderType;
  qty: number;
  filled: number;
  avgPx: number;
  price?: number; // limit price
  stopPx?: number;
  reduceOnly: boolean;
  postOnly: boolean;
  tif: 'GTC' | 'IOC' | 'FOK';
  status: OrdStatus;
  queueAhead?: number;
  parentId?: number;
  ocoGroup?: number;
  bracket?: { tp?: number; sl?: number };
  reason?: string;
  fees: number;
}

export interface Fill {
  id: number;
  orderId: number;
  ts: number;
  symbol: string;
  side: OrdSide;
  qty: number;
  price: number;
  fee: number;
  liquidity: 'maker' | 'taker';
  realized: number;
}

export interface Position {
  symbol: string;
  qty: number; // signed
  avgPx: number;
  realized: number;
  funding: number;
  fees: number;
}

export interface RiskLimits {
  maxOrderQty: number;
  maxPositionNotional: number;
  maxDailyLoss: number; // USD
}

export interface PaperConfig {
  makerBps: number;
  takerBps: number;
  startBalance: number;
  leverage: number;
  limits: RiskLimits;
}

export interface LogEntry {
  ts: number;
  level: 'info' | 'warn' | 'error';
  msg: string;
}

let OID = 1,
  FID = 1,
  OCO = 1;

/**
 * Bookmap Execution Pro-style automation for the simulated account (0 = off):
 * breakeven stop (after N ticks in favour, move protective stops to entry ± M ticks),
 * trailing stop (after a trigger distance, keep stops N ticks behind the best price reached),
 * cancel all working orders on the symbol when the position returns to flat,
 * shrink exit orders when the position is scaled out, cancel the rest of a resting entry after a partial fill.
 */
export interface ExecAutomation {
  breakevenTicks: number;
  breakevenPlus: number;
  trailTrigger: number;
  trailTicks: number;
  cancelAllOnFlat: boolean;
  /** reduce-only orders larger than the position shrink to it after every fill */
  resizeOnScaleOut: boolean;
  /** a resting (non-reduce-only) limit that fills partially has its remainder cancelled */
  cancelRestOnPartial: boolean;
}

export class PaperEngine {
  automation: ExecAutomation = { breakevenTicks: 0, breakevenPlus: 0, trailTrigger: 0, trailTicks: 0, cancelAllOnFlat: false, resizeOnScaleOut: false, cancelRestOnPartial: false };
  private bestSince = new Map<string, number>();
  private wasOpen = new Map<string, boolean>();
  cfg: PaperConfig;
  balance: number;
  orders: PaperOrder[] = [];
  fills: Fill[] = [];
  positions = new Map<string, Position>();
  log: LogEntry[] = [];
  version = 0;
  dayStart = 0;
  dayStartEquity: number;
  equityCurve: { ts: number; eq: number }[] = [];
  private lastPx = new Map<string, number>();

  constructor(cfg: Partial<PaperConfig> = {}) {
    this.cfg = { makerBps: 2, takerBps: 5, startBalance: 100_000, leverage: 5, limits: { maxOrderQty: 50, maxPositionNotional: 1_000_000, maxDailyLoss: 10_000 }, ...cfg };
    this.balance = this.cfg.startBalance;
    this.dayStartEquity = this.balance;
  }

  /** settings (cfg / automation) edited: bump the version so the account is saved and views refresh */
  configChanged() {
    this.bump();
  }

  private bump() {
    this.version++;
  }

  private note(ts: number, level: LogEntry['level'], msg: string) {
    this.log.push({ ts, level, msg });
    if (this.log.length > 1000) this.log.shift();
  }

  pos(symbol: string): Position {
    let p = this.positions.get(symbol);
    if (!p) this.positions.set(symbol, (p = { symbol, qty: 0, avgPx: 0, realized: 0, funding: 0, fees: 0 }));
    return p;
  }

  unrealized(symbol: string, mark: number) {
    const p = this.positions.get(symbol);
    return p ? p.qty * (mark - p.avgPx) : 0;
  }

  equity(marks: Record<string, number> = {}) {
    let u = 0;
    for (const p of this.positions.values()) {
      if (!p.qty) continue;
      const given = marks[p.symbol];
      const m = Number.isFinite(given) ? given : this.lastPx.get(p.symbol);
      if (m !== undefined) u += p.qty * (m - p.avgPx);
    }
    return this.balance + u;
  }

  /**
   * Bookmap DOM Pro "theo price": the exit price at which the symbol's overall P&L is zero —
   * realized P&L − fees − funding so far, plus the open position closed at P minus a taker exit fee:
   *   q·(P − A) − |q|·P·f + (R − F − Fu) = 0  ⇒  P = (q·A − (R − F − Fu)) / (q − |q|·f)
   */
  theoPrice(symbol: string): number {
    const p = this.positions.get(symbol);
    if (!p || p.qty === 0) return NaN;
    const f = this.cfg.takerBps / 1e4;
    const den = p.qty - Math.abs(p.qty) * f;
    return den ? (p.qty * p.avgPx - (p.realized - p.fees - p.funding)) / den : NaN;
  }

  /** estimated isolated-margin liquidation price (simplified: maintenance 0.5%) */
  liquidationPx(symbol: string): number {
    const p = this.positions.get(symbol);
    if (!p || p.qty === 0) return NaN;
    const margin = (Math.abs(p.qty) * p.avgPx) / this.cfg.leverage;
    const mm = 0.005;
    return p.qty > 0 ? p.avgPx - (margin - Math.abs(p.qty) * p.avgPx * mm) / Math.abs(p.qty) : p.avgPx + (margin - Math.abs(p.qty) * p.avgPx * mm) / Math.abs(p.qty);
  }

  private checkRisk(o: PaperOrder, refPx: number): string | null {
    const L = this.cfg.limits;
    if (o.qty <= 0 || !isFinite(o.qty)) return 'invalid quantity';
    if (o.qty > L.maxOrderQty) return `order qty ${o.qty} > max ${L.maxOrderQty}`;
    const p = this.pos(o.symbol);
    const after = p.qty + (o.side === 'buy' ? o.qty : -o.qty);
    if (!o.reduceOnly && Math.abs(after) * refPx > L.maxPositionNotional && Math.abs(after) > Math.abs(p.qty)) return `position notional would exceed $${L.maxPositionNotional.toLocaleString()}`;
    if (this.dayStartEquity - this.equity() >= L.maxDailyLoss && !o.reduceOnly) return `daily loss limit $${L.maxDailyLoss.toLocaleString()} reached — reduce-only`;
    const reqMargin = (Math.abs(after) * refPx) / this.cfg.leverage;
    if (reqMargin > this.equity() && Math.abs(after) > Math.abs(p.qty)) return 'insufficient margin';
    if (o.reduceOnly && (p.qty === 0 || Math.sign(after) === Math.sign(p.qty) && Math.abs(after) > Math.abs(p.qty))) return 'reduce-only would increase position';
    return null;
  }

  place(o: Omit<PaperOrder, 'id' | 'filled' | 'avgPx' | 'status' | 'fees' | 'ts'>, book: OrderBook | null, now: number): PaperOrder {
    const order: PaperOrder = { ...o, id: OID++, ts: now, filled: 0, avgPx: 0, status: 'working', fees: 0 };
    const ref = book && book.ready ? book.mid() : this.lastPx.get(o.symbol) ?? o.price ?? 0;
    const err = this.checkRisk(order, ref);
    if (err) {
      order.status = 'rejected';
      order.reason = err;
      this.orders.push(order);
      this.note(now, 'warn', `REJECT #${order.id} ${o.side} ${o.qty} ${o.symbol}: ${err}`);
      this.bump();
      return order;
    }
    this.orders.push(order);
    this.note(now, 'info', `NEW #${order.id} ${o.type.toUpperCase()} ${o.side} ${o.qty} ${o.symbol}${o.price ? ' @ ' + o.price : ''}${o.stopPx ? ' stop ' + o.stopPx : ''}`);
    if (o.type === 'market') this.execMarket(order, book, now);
    else if (o.type === 'limit') this.initLimit(order, book, now);
    else order.status = 'pending-trigger';
    this.logEnd(order, now);
    this.bump();
    return order;
  }

  /** log an order that ended without its own log line (no book, no depth, unfilled IOC/FOK remainder) */
  private logEnd(o: PaperOrder, now: number) {
    if (o.reason === 'post-only would cross' || o.reason?.startsWith('reduce-only')) return; // logged where it happened
    if (o.status === 'rejected') this.note(now, 'warn', `REJECT #${o.id} ${o.side} ${o.qty} ${o.symbol}: ${o.reason}`);
    else if (o.status === 'cancelled') this.note(now, 'warn', `CANCEL #${o.id} (${o.reason}), ${o.filled ? `${o.filled} of ${o.qty} filled` : 'nothing filled'}`);
  }

  /** symbols that must keep receiving prices: open positions and live orders */
  activeSymbols(): Set<string> {
    const out = new Set<string>();
    for (const p of this.positions.values()) if (p.qty) out.add(p.symbol);
    for (const o of this.orders) if (['working', 'partial', 'pending-trigger'].includes(o.status)) out.add(o.symbol);
    return out;
  }

  cancel(id: number, now: number, reason = 'user') {
    const o = this.orders.find((x) => x.id === id);
    if (!o || !['working', 'partial', 'pending-trigger'].includes(o.status)) return;
    o.status = 'cancelled';
    o.reason = reason;
    this.note(now, 'info', `CANCEL #${id} (${reason})`);
    this.bump();
  }

  cancelAll(now: number, symbol?: string) {
    for (const o of this.orders) if ((!symbol || o.symbol === symbol) && ['working', 'partial', 'pending-trigger'].includes(o.status)) this.cancel(o.id, now, 'cancel all');
  }

  flatten(symbol: string, book: OrderBook | null, now: number) {
    this.cancelAll(now, symbol);
    const p = this.positions.get(symbol);
    if (p && p.qty !== 0) this.place({ symbol, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty), reduceOnly: true, postOnly: false, tif: 'IOC' }, book, now);
  }

  private initLimit(o: PaperOrder, book: OrderBook | null, now: number) {
    const px = o.price!;
    if (book && book.ready) {
      const bestAsk = book.toPrice(book.bestAsk),
        bestBid = book.toPrice(book.bestBid);
      const marketable = o.side === 'buy' ? px >= bestAsk : px <= bestBid;
      if (marketable) {
        if (o.postOnly) {
          o.status = 'cancelled';
          o.reason = 'post-only would cross';
          this.note(now, 'warn', `#${o.id} post-only cancelled (would take liquidity)`);
          return;
        }
        this.execMarket(o, book, now, px); // marketable limit: walk book up to limit price
        if (o.status === 'filled' || o.status === 'cancelled') return;
      }
      o.queueAhead = book.size(o.side === 'buy' ? 1 : -1, book.toPi(px));
    } else o.queueAhead = 0;
    if (o.tif === 'IOC' || o.tif === 'FOK') {
      if (o.status !== 'filled') {
        o.status = 'cancelled';
        o.reason = `${o.tif} unfilled remainder`;
      }
    }
  }

  private execMarket(o: PaperOrder, book: OrderBook | null, now: number, limitPx?: number) {
    if (!book || !book.ready) {
      o.status = 'rejected';
      o.reason = 'no order book (cannot simulate fill)';
      return;
    }
    const side: 1 | -1 = o.side === 'buy' ? -1 : 1; // consume asks for buys
    const levels = book.top(side, 2000);
    let rem = o.qty - o.filled;
    if (o.tif === 'FOK') {
      let avail = 0;
      for (const [pi, q] of levels) {
        const px = book.toPrice(pi);
        if (limitPx !== undefined && (o.side === 'buy' ? px > limitPx : px < limitPx)) break;
        avail += q;
      }
      if (avail + 1e-12 < rem) {
        o.status = 'cancelled';
        o.reason = 'FOK: insufficient depth';
        return;
      }
    }
    for (const [pi, q] of levels) {
      if (rem <= 1e-12 || o.status === 'cancelled') break;
      const px = book.toPrice(pi);
      if (limitPx !== undefined && (o.side === 'buy' ? px > limitPx : px < limitPx)) break;
      const take = Math.min(q, rem);
      this.fill(o, take, px, 'taker', now);
      rem -= take;
    }
    if (rem > 1e-12 && o.type === 'market' && o.status !== 'cancelled') {
      o.status = o.filled > 0 ? 'cancelled' : 'rejected';
      o.reason = 'insufficient visible depth; remainder cancelled';
    }
  }

  private fill(o: PaperOrder, qty: number, px: number, liq: 'maker' | 'taker', now: number) {
    const p = this.pos(o.symbol);
    // reduce-only is enforced at fill time too: it may close the position, never flip or grow it
    let clamped = false;
    if (o.reduceOnly) {
      const opposite = (o.side === 'buy' && p.qty < 0) || (o.side === 'sell' && p.qty > 0);
      const allowed = opposite ? Math.abs(p.qty) : 0;
      if (allowed <= 1e-12) {
        o.status = 'cancelled';
        o.reason = 'reduce-only: no position left to reduce';
        this.note(now, 'info', `CANCEL #${o.id} (reduce-only, position already closed)`);
        this.cancelOco(o, now);
        return;
      }
      if (qty > allowed + 1e-12) {
        qty = allowed;
        clamped = true;
      }
    }
    const fee = qty * px * ((liq === 'maker' ? this.cfg.makerBps : this.cfg.takerBps) / 1e4);
    const signed = o.side === 'buy' ? qty : -qty;
    let realized = 0;
    if (p.qty === 0 || Math.sign(p.qty) === Math.sign(signed)) {
      p.avgPx = (p.avgPx * Math.abs(p.qty) + px * qty) / (Math.abs(p.qty) + qty);
      p.qty += signed;
    } else {
      const closing = Math.min(Math.abs(p.qty), qty);
      realized = closing * (px - p.avgPx) * Math.sign(p.qty);
      p.qty += signed;
      if (Math.abs(p.qty) < 1e-12) {
        p.qty = 0;
        p.avgPx = 0;
      } else if (Math.sign(p.qty) === Math.sign(signed)) p.avgPx = px; // flipped
    }
    p.realized += realized;
    p.fees += fee;
    this.balance += realized - fee;
    o.avgPx = (o.avgPx * o.filled + px * qty) / (o.filled + qty);
    o.filled += qty;
    o.fees += fee;
    o.status = o.filled >= o.qty - 1e-12 ? 'filled' : 'partial';
    this.fills.push({ id: FID++, orderId: o.id, ts: now, symbol: o.symbol, side: o.side, qty, price: px, fee, liquidity: liq, realized });
    this.note(now, 'info', `FILL #${o.id} ${o.side} ${qty} @ ${px} (${liq}, fee ${fee.toFixed(4)})`);
    if (clamped && o.status !== 'filled') {
      o.status = 'cancelled';
      o.reason = 'reduce-only remainder cancelled (position closed)';
      this.note(now, 'info', `CANCEL #${o.id} remainder (reduce-only, position closed)`);
    }
    // brackets protect what has filled so far, growing with each partial fill
    if (o.bracket && !o.parentId) this.syncBracket(o, now);
    if (o.status === 'filled' || clamped) this.cancelOco(o, now);
    const a = this.automation;
    if (a.cancelRestOnPartial && liq === 'maker' && !o.reduceOnly && o.type === 'limit' && o.status === 'partial') this.cancel(o.id, now, 'rest cancelled after partial fill');
    if (a.resizeOnScaleOut) this.resizeExits(o.symbol, now);
  }

  /** create the bracket's TP/SL on the first fill of the parent and keep their size equal to the filled quantity */
  private syncBracket(o: PaperOrder, now: number) {
    const kids = this.orders.filter((k) => k.parentId === o.id);
    if (!kids.length) {
      const g = OCO++;
      const exitSide: OrdSide = o.side === 'buy' ? 'sell' : 'buy';
      if (o.bracket!.tp) this.orders.push({ id: OID++, ts: now, symbol: o.symbol, side: exitSide, type: 'limit', qty: o.filled, filled: 0, avgPx: 0, price: o.bracket!.tp, reduceOnly: true, postOnly: false, tif: 'GTC', status: 'working', parentId: o.id, ocoGroup: g, fees: 0, queueAhead: 0 });
      if (o.bracket!.sl) this.orders.push({ id: OID++, ts: now, symbol: o.symbol, side: exitSide, type: 'stop', qty: o.filled, filled: 0, avgPx: 0, stopPx: o.bracket!.sl, reduceOnly: true, postOnly: false, tif: 'GTC', status: 'pending-trigger', parentId: o.id, ocoGroup: g, fees: 0 });
      this.note(now, 'info', `BRACKET for #${o.id}: TP ${o.bracket!.tp ?? '—'} SL ${o.bracket!.sl ?? '—'} × ${o.filled}`);
      return;
    }
    for (const k of kids) if (['working', 'partial', 'pending-trigger'].includes(k.status) && k.qty < o.filled) k.qty = o.filled;
  }

  private cancelOco(o: PaperOrder, now: number) {
    if (o.ocoGroup) for (const s of this.orders) if (s.ocoGroup === o.ocoGroup && s.id !== o.id && ['working', 'partial', 'pending-trigger'].includes(s.status)) this.cancel(s.id, now, 'OCO');
  }

  /** Execution Pro "resize on scale-out": exit orders never exceed the open position */
  private resizeExits(symbol: string, now: number) {
    const p = this.positions.get(symbol);
    const open = p ? Math.abs(p.qty) : 0;
    if (open < 1e-12) return; // flat: handled by the reduce-only clamp / cancel-all-on-flat
    const exitSide: OrdSide = p!.qty > 0 ? 'sell' : 'buy';
    for (const o of this.orders) {
      if (o.symbol !== symbol || !o.reduceOnly || o.side !== exitSide || !['working', 'partial', 'pending-trigger'].includes(o.status)) continue;
      if (o.qty - o.filled > open + 1e-12) {
        const to = +(o.filled + open).toFixed(10);
        this.note(now, 'info', `RESIZE #${o.id} ${o.qty} → ${to} (scale-out)`);
        o.qty = to;
      }
    }
  }

  /** feed every live trade print */
  onTrade(symbol: string, ts: number, price: number, size: number, side: 'buy' | 'sell', book: OrderBook | null) {
    this.lastPx.set(symbol, price);
    let changed = false;
    for (const o of this.orders) {
      if (o.symbol !== symbol) continue;
      if (o.status === 'pending-trigger') {
        const trig = o.side === 'buy' ? price >= o.stopPx! : price <= o.stopPx!;
        if (trig) {
          this.note(ts, 'info', `TRIGGER #${o.id} stop ${o.stopPx} @ last ${price}`);
          if (o.type === 'stop') {
            // stop-market: becomes a market order and walks the book
            o.type = 'market';
            o.status = 'working';
            o.reason = `stop ${o.stopPx} triggered`;
            this.execMarket(o, book, ts);
            this.logEnd(o, ts);
          }
          if (o.type === 'stop-limit') {
            o.type = 'limit';
            o.status = 'working';
            this.initLimit(o, book, ts);
          }
          changed = true;
        }
        continue;
      }
      if (o.type !== 'limit' || !(o.status === 'working' || o.status === 'partial')) continue;
      const px = o.price!;
      const through = o.side === 'buy' ? price < px : price > px;
      // a SELL aggressor trades against resting bids (our buy limit); BUY aggressor against asks
      const relevant = (o.side === 'buy' && side === 'sell') || (o.side === 'sell' && side === 'buy');
      if (through) {
        this.fill(o, o.qty - o.filled, px, 'maker', ts);
        changed = true;
      } else if (price === px && relevant) {
        let vol = size;
        if ((o.queueAhead ?? 0) > 0) {
          const used = Math.min(vol, o.queueAhead!);
          o.queueAhead! -= used;
          vol -= used;
        }
        if (vol > 0) {
          this.fill(o, Math.min(vol, o.qty - o.filled), px, 'maker', ts);
          changed = true;
        }
      }
    }
    if (book && this.automate(symbol, price, ts, book.tick)) changed = true;
    if (changed) this.bump();
  }

  /** Execution Pro automation; returns true when an order was changed */
  private automate(symbol: string, price: number, ts: number, tick: number): boolean {
    const a = this.automation;
    const p = this.positions.get(symbol);
    const live = (o: PaperOrder) => o.symbol === symbol && ['working', 'partial', 'pending-trigger'].includes(o.status);
    if (!p || Math.abs(p.qty) < 1e-12) {
      let changed = false;
      if (this.wasOpen.get(symbol) && a.cancelAllOnFlat)
        for (const o of this.orders)
          if (live(o)) {
            this.cancel(o.id, ts, 'cancel all on flat');
            changed = true;
          }
      this.wasOpen.set(symbol, false);
      this.bestSince.delete(symbol);
      return changed;
    }
    this.wasOpen.set(symbol, true);
    if (!(tick > 0) || (!a.breakevenTicks && !a.trailTrigger)) return false;
    const side = p.qty > 0 ? 1 : -1;
    const best = this.bestSince.has(symbol) ? (side > 0 ? Math.max(this.bestSince.get(symbol)!, price) : Math.min(this.bestSince.get(symbol)!, price)) : price;
    this.bestSince.set(symbol, best);
    const fav = (side * (best - p.avgPx)) / tick; // ticks in favour at the best price reached
    let target = NaN;
    if (a.breakevenTicks > 0 && fav >= a.breakevenTicks) target = p.avgPx + side * a.breakevenPlus * tick;
    if (a.trailTrigger > 0 && fav >= a.trailTrigger) {
      const tr = best - side * a.trailTicks * tick;
      target = isFinite(target) ? (side > 0 ? Math.max(target, tr) : Math.min(target, tr)) : tr;
    }
    if (!isFinite(target)) return false;
    target = +(Math.round(target / tick) * tick).toFixed(10);
    let changed = false;
    for (const o of this.orders) {
      // protective stops on the opposite side only move in the position's favour
      if (!live(o) || o.status !== 'pending-trigger' || !o.reduceOnly || o.stopPx === undefined) continue;
      if ((side > 0 && o.side !== 'sell') || (side < 0 && o.side !== 'buy')) continue;
      if (side > 0 ? target > o.stopPx : target < o.stopPx) {
        // consecutive moves of one stop are merged into a single log line (a trail moves every tick)
        const why = a.trailTrigger && fav >= a.trailTrigger ? 'trail' : 'breakeven';
        const last = this.log[this.log.length - 1];
        const tag = `STOP #${o.id} `;
        if (last && last.msg.startsWith(tag) && last.msg.endsWith(`(${why})`)) {
          last.msg = `${tag}${last.msg.slice(tag.length).split(' → ')[0]} → ${target} (${why})`;
          last.ts = ts;
        } else this.note(ts, 'info', `${tag}${o.stopPx} → ${target} (${why})`);
        o.stopPx = target;
        changed = true;
      }
    }
    return changed;
  }

  /** apply perp funding: rate is per funding interval; longs pay when rate > 0 */
  applyFunding(symbol: string, rate: number, mark: number, ts: number) {
    const p = this.positions.get(symbol);
    if (!p || p.qty === 0) return;
    const cost = p.qty * mark * rate;
    p.funding += cost;
    this.balance -= cost;
    this.note(ts, 'info', `FUNDING ${symbol} rate ${(rate * 100).toFixed(4)}% → ${cost >= 0 ? 'paid' : 'received'} ${Math.abs(cost).toFixed(2)}`);
    this.bump();
  }

  snapshot(ts: number) {
    // an open position without a price yet (just started) would put a false step into the curve
    for (const p of this.positions.values()) if (p.qty && !this.lastPx.has(p.symbol)) return;
    const day = Math.floor(ts / 86400000);
    if (day !== this.dayStart) {
      this.dayStart = day;
      this.dayStartEquity = this.equity();
    }
    this.equityCurve.push({ ts, eq: this.equity() });
    if (this.equityCurve.length > 20000) this.equityCurve.splice(0, 5000);
  }

  reset() {
    this.balance = this.cfg.startBalance;
    this.orders = [];
    this.fills = [];
    this.positions.clear();
    this.log = [];
    this.equityCurve = [];
    this.dayStartEquity = this.balance;
    this.bump();
  }

  toJSON() {
    return { cfg: this.cfg, automation: this.automation, balance: this.balance, orders: this.orders, fills: this.fills, positions: [...this.positions.values()], log: this.log.slice(-200), equityCurve: this.equityCurve.slice(-5000), dayStart: this.dayStart, dayStartEquity: this.dayStartEquity, lastPx: [...this.lastPx].filter(([s]) => this.positions.get(s)?.qty) };
  }

  load(j: any) {
    if (!j) return;
    this.cfg = { ...this.cfg, ...j.cfg };
    this.automation = { ...this.automation, ...j.automation };
    this.balance = j.balance;
    this.orders = j.orders ?? [];
    this.fills = j.fills ?? [];
    this.positions = new Map((j.positions ?? []).map((p: Position) => [p.symbol, p]));
    this.log = j.log ?? [];
    this.equityCurve = j.equityCurve ?? [];
    // the daily-loss limit counts from the start of the day, not from the last restart
    if (Number.isFinite(j.dayStart) && Number.isFinite(j.dayStartEquity)) {
      this.dayStart = j.dayStart;
      this.dayStartEquity = j.dayStartEquity;
    } else this.dayStartEquity = this.balance;
    this.lastPx = new Map(j.lastPx ?? []);
    OID = Math.max(OID, ...this.orders.map((o) => o.id + 1), 1);
    FID = Math.max(FID, ...this.fills.map((f) => f.id + 1), 1);
    // OCO groups too: a restored working bracket must not share a group with a new one
    OCO = Math.max(OCO, ...this.orders.map((o) => (o.ocoGroup ?? 0) + 1), 1);
    this.bump();
  }
}
