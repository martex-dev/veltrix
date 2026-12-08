/**
 * Pure alert logic (no UI, no storage) so it can be unit-tested:
 *  - line alerts: price crossing a horizontal line, a trend line (extended as a ray to the right),
 *    or a channel edge drawn on a chart
 *  - burst alerts (Bookmap): absorption / sweep / iceberg / stop volume ≥ V within T
 *  - message templates with ${…} keywords and ${multi} aggregation (Bookmap alert syntax)
 */

/** "08:00-17:30" → minutes of the day [from, to]; a window may pass midnight ("22:00-02:00") */
export function parseHours(s: string): [number, number] | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})\s*$/.exec(s);
  if (!m) return null;
  const [a, b, c, d] = m.slice(1).map(Number);
  if (a > 24 || c > 24 || b > 59 || d > 59) return null;
  const from = a * 60 + b,
    to = c * 60 + d;
  return from === to || from > 1440 || to > 1440 ? null : [from, to];
}
export const fmtHours = ([a, b]: [number, number]) => [a, b].map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`).join('–');
/** is a rule active at time t? (hours in local time, the end not included) */
export function activeAt(r: { hours?: [number, number]; until?: number }, t: number): boolean {
  if (r.until !== undefined && t >= r.until) return false;
  if (!r.hours) return true;
  const d = new Date(t);
  const m = d.getHours() * 60 + d.getMinutes();
  const [a, b] = r.hours;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

export interface AlertLine {
  /** 'hline': price p1 at all times; 'ray': through (t1,p1)-(t2,p2), extended beyond t2, inactive before t1 */
  kind: 'hline' | 'ray';
  t1: number;
  p1: number;
  t2?: number;
  p2?: number;
}

/** price level of the line at time t (NaN where the line does not exist) */
export function lineValueAt(l: AlertLine, t: number): number {
  if (l.kind === 'hline') return l.p1;
  if (l.t2 === undefined || l.p2 === undefined || l.t2 === l.t1) return l.p1;
  const [ta, pa, tb, pb] = l.t1 <= l.t2 ? [l.t1, l.p1, l.t2, l.p2] : [l.t2, l.p2, l.t1, l.p1];
  if (t < ta) return NaN;
  return pa + ((pb - pa) * (t - ta)) / (tb - ta);
}

/**
 * Did price cross the line between two consecutive trades? Compares each trade with the
 * line's value AT ITS OWN time, so a rising trend line can be crossed by a flat price.
 */
export function lineCross(l: AlertLine, prev: { t: number; p: number }, cur: { t: number; p: number }): 'up' | 'down' | null {
  const a = lineValueAt(l, prev.t),
    b = lineValueAt(l, cur.t);
  if (!isFinite(a) || !isFinite(b)) return null;
  if (prev.p < a && cur.p >= b) return 'up';
  if (prev.p > a && cur.p <= b) return 'down';
  return null;
}

export type BurstKind = 'absorption' | 'sweep' | 'iceberg' | 'stop';

export interface BurstHit {
  type: BurstKind;
  side: 'Buy' | 'Sell';
  size: number;
  /** VWAP of the qualifying volume */
  price: number;
  /** ms between the first and the last contributing print (0 for a single print) */
  time: number;
}

/**
 * Sliding-window burst detector. Absorption: per price and aggressor side. Sweep: per aggressor
 * side across prices, needing ≥ `levels` distinct prices. Iceberg / stop: per side over the
 * corresponding flow events. Fires when the window volume reaches `minVol`, then clears that
 * window so one burst produces one alert.
 */
export class BurstTracker {
  private win = new Map<string, { t: number; p: number; v: number }[]>();
  constructor(
    public kind: BurstKind,
    public minVol: number,
    public windowMs: number,
    public levels = 1,
  ) {}

  /** feed a print (trades for absorption/sweep; event volumes for iceberg/stop). side: +1 buy, −1 sell */
  push(t: number, price: number, vol: number, side: 1 | -1): BurstHit | null {
    const key = this.kind === 'absorption' ? `${price}|${side}` : `${side}`;
    let w = this.win.get(key);
    if (!w) this.win.set(key, (w = []));
    w.push({ t, p: price, v: vol });
    while (w.length && w[0].t < t - this.windowMs) w.shift();
    let v = 0,
      pv = 0;
    for (const x of w) (v += x.v), (pv += x.p * x.v);
    if (v < this.minVol) return null;
    if (this.kind === 'sweep' && new Set(w.map((x) => x.p)).size < this.levels) return null;
    const hit: BurstHit = { type: this.kind, side: side > 0 ? 'Buy' : 'Sell', size: v, price: pv / v, time: w[w.length - 1].t - w[0].t };
    this.win.set(key, []);
    return hit;
  }
}

export const DEFAULT_TEMPLATE = '${type} ${side} alert at ${sym}: ${size} at ${price} within ${time} ms${multi}${N} × ${type} alerts at ${sym}';

/**
 * Bookmap-style templates. Keywords: ${type} ${symbol} ${exchange} ${sym} ${size} ${side} ${time}
 * ${price} ${N}. Text before ${multi} is used for a single alert, text after it when N > 1
 * alerts were aggregated (without ${multi} the whole template is used either way).
 */
export function renderTemplate(tpl: string, v: { type: string; symbol: string; exchange: string; side: string; size: number; price: number; time: number; N?: number }): string {
  const N = v.N ?? 1;
  const [single, multi] = tpl.includes('${multi}') ? tpl.split('${multi}') : [tpl, tpl];
  const body = N > 1 ? multi : single;
  const num = (x: number, d: number) => (Number.isInteger(x) ? String(x) : x.toFixed(d));
  const map: Record<string, string> = {
    type: v.type,
    symbol: v.symbol,
    exchange: v.exchange,
    sym: v.symbol.replace(/[^A-Za-z]/g, '').slice(0, 3),
    size: num(v.size, 3),
    side: v.side,
    time: String(Math.round(v.time)),
    price: num(v.price, 2),
    N: String(N),
  };
  return body.replace(/\$\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m));
}

export interface LargeHit {
  side: 1 | -1;
  size: number;
  /** VWAP of the tape (or the trade price) */
  price: number;
  fills: number;
  levels: number;
  t0: number;
  t1: number;
}

/**
 * Bookmap Large Trades Alert. `unit: 'trade'` checks every individual trade event;
 * `unit: 'tape'` first merges consecutive same-side fills that share one matching timestamp
 * (one aggressive order on crypto venues — a reconstruction, as in the tape engine) and checks
 * the merged tape when it closes: on the next differing fill, or via `flush` after `idleMs`.
 */
export class LargeTradeTracker {
  private cur: { side: 1 | -1; ts: number; size: number; pv: number; fills: number; px: Set<number>; wall: number } | null = null;
  constructor(
    public unit: 'tape' | 'trade',
    public minSize: number,
  ) {}
  push(ts: number, price: number, size: number, side: 1 | -1, wall = ts): LargeHit | null {
    if (this.unit === 'trade') return size >= this.minSize ? { side, size, price, fills: 1, levels: 1, t0: ts, t1: ts } : null;
    const c = this.cur;
    if (c && c.side === side && c.ts === ts) {
      c.size += size;
      c.pv += price * size;
      c.fills++;
      c.px.add(price);
      c.wall = wall;
      return null;
    }
    const out = this.close();
    this.cur = { side, ts, size, pv: price * size, fills: 1, px: new Set([price]), wall };
    return out;
  }
  /** close the open tape if no fill arrived for `idleMs` (wall clock) */
  flush(wallNow: number, idleMs: number): LargeHit | null {
    return this.cur && wallNow - this.cur.wall >= idleMs ? this.close() : null;
  }
  private close(): LargeHit | null {
    const c = this.cur;
    this.cur = null;
    if (!c || c.size < this.minSize) return null;
    return { side: c.side, size: c.size, price: c.pv / c.size, fills: c.fills, levels: c.px.size, t0: c.ts, t1: c.ts };
  }
}

