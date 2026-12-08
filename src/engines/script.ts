/**
 * Script runtime (Bookmap's Python/Java API, Sierra Chart's ACSIL, MotiveWave's SDK — functional equivalent in
 * JavaScript). A script registers handlers for trades, the book, finished bars and timers; it draws lines and
 * marks and may ask for simulated orders. Runs in a worker (scriptWorker.ts); nothing here touches the page.
 */
import * as I from './indicators';

export interface SBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** taker buys minus taker sells; NaN when the source does not say */
  delta: number;
  /** true for bars loaded from history, before the script was started */
  past: boolean;
}
export interface STrade {
  time: number;
  price: number;
  size: number;
  side: 'buy' | 'sell';
}
export interface SBook {
  time: number;
  bid: number;
  ask: number;
  /** [price, size], best first */
  bids: [number, number][];
  asks: [number, number][];
}
export interface LineDef {
  name: string;
  /** 'price' draws over price; any other name is a pane of its own */
  pane: string;
  color?: string;
}
export interface ParamDef {
  name: string;
  def: number;
  min?: number;
  max?: number;
  step?: number;
}
export interface SMark {
  t: number;
  price: number;
  text: string;
  side: 1 | -1 | 0;
}
export interface SOrder {
  kind: 'order' | 'flat' | 'cancel';
  side: 'buy' | 'sell';
  qty: number;
  limit?: number;
  stop?: number;
  target?: number;
  stopLoss?: number;
}
export interface ScriptOut {
  points: [line: number, t: number, v: number][];
  marks: SMark[];
  logs: string[];
  orders: SOrder[];
  alerts: string[];
  /** why the script stopped itself */
  stopped?: string;
}
export interface ScriptInfo {
  lines: LineDef[];
  params: ParamDef[];
  /** bar lengths it wants, e.g. "1m", "10s" */
  bars: string[];
}
export type Compile = (names: string[], code: string) => (...args: unknown[]) => unknown;

const UNIT: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** "10s", "5m", "4h", "1d" in milliseconds; NaN if it is not one */
export function barMs(x: string): number {
  const m = /^([1-9]\d{0,3})([smhd])$/.exec(x);
  return m ? +m[1] * UNIT[m[2]] : NaN;
}

const str = (x: unknown): string => {
  if (typeof x === 'string') return x;
  if (typeof x === 'number') return Number.isInteger(x) ? String(x) : String(+x.toPrecision(8));
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
};

export const MAX_ERRORS = 10;
const CAP = { logs: 50, marks: 200, points: 4000, orders: 10, lines: 12, alerts: 3, ticks: 5000 };
const NAMES = ['param', 'line', 'mark', 'log', 'onTrade', 'onBook', 'onBar', 'every', 'buy', 'sell', 'flatten', 'cancelAll', 'position', 'now', 'market', 'ta', 'stop', 'alert', 'ticks', 'book'];

type BarSub = { ms: number; fn: (b: SBar, all: SBar[]) => void; bars: SBar[]; cur: SBar | null; ignoreBefore: number };

export class ScriptRuntime {
  private lines: LineDef[] = [];
  private params: ParamDef[] = [];
  private tradeFns: ((t: STrade) => void)[] = [];
  private bookFns: ((b: SBook) => void)[] = [];
  private timers: { ms: number; fn: () => void; next: number }[] = [];
  private subs: (BarSub & { name: string })[] = [];
  private out: ScriptOut = { points: [], marks: [], logs: [], orders: [], alerts: [] };
  private recent: STrade[] = [];
  private lastBook: SBook | null = null;
  private lastAlert = -Infinity;
  private errors = 0;
  private started = false;
  private clock = 0;
  private last = NaN;
  private pos = { qty: 0, avg: 0, equity: 0 };
  stopped = '';

  constructor(code: string, values: Record<string, number>, market: { symbol: string; tick: number; lot: number }, compile: Compile = (n, c) => new Function(...n, c) as any) {
    const order = (side: 'buy' | 'sell') => (qty: number, o: Partial<SOrder> = {}) => {
      if (!this.started) return;
      if (!(qty > 0) || !Number.isFinite(qty)) throw new Error(`${side}: size must be a positive number`);
      if (this.out.orders.length >= CAP.orders) return this.halt('too many orders at once');
      this.out.orders.push({ kind: 'order', side, qty, limit: o.limit, stop: o.stop, target: o.target, stopLoss: o.stopLoss });
    };
    const reg = <T>(list: T[]) => (fn: T) => {
      if (typeof fn !== 'function') throw new Error('a function is needed here');
      list.push(fn);
    };
    const api: Record<string, unknown> = {
      param: (name: string, def: number, o: Partial<ParamDef> = {}) => {
        this.params.push({ name: String(name), def: +def, min: o.min, max: o.max, step: o.step });
        const v = values[name];
        return typeof v === 'number' && Number.isFinite(v) ? v : +def;
      },
      line: (name: string, o: { pane?: string; color?: string } = {}) => {
        if (this.lines.length >= CAP.lines) throw new Error(`at most ${CAP.lines} lines`);
        const i = this.lines.push({ name: String(name), pane: String(o.pane ?? name), color: typeof o.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : undefined }) - 1;
        return {
          add: (v: number, t = this.clock) => {
            if (this.out.points.length < CAP.points) this.out.points.push([i, t, Number.isFinite(v) ? +v : NaN]);
          },
        };
      },
      mark: (text: string, o: { price?: number; side?: 'buy' | 'sell'; time?: number } = {}) => {
        if (this.out.marks.length < CAP.marks) this.out.marks.push({ t: o.time ?? this.clock, price: o.price ?? this.last, text: String(text).slice(0, 40), side: o.side === 'buy' ? 1 : o.side === 'sell' ? -1 : 0 });
      },
      log: (...x: unknown[]) => this.log(x.map(str).join(' ')),
      onTrade: reg(this.tradeFns),
      onBook: reg(this.bookFns),
      onBar: (len: string, fn: BarSub['fn']) => {
        const ms = barMs(String(len));
        if (!ms) throw new Error(`onBar: "${len}" is not a bar length (10s, 1m, 4h …)`);
        if (typeof fn !== 'function') throw new Error('onBar needs a function');
        this.subs.push({ name: String(len), ms, fn, bars: [], cur: null, ignoreBefore: 0 });
      },
      every: (ms: number, fn: () => void) => {
        if (typeof fn !== 'function') throw new Error('every needs a function');
        this.timers.push({ ms: Math.max(100, +ms || 1000), fn, next: 0 });
      },
      buy: order('buy'),
      sell: order('sell'),
      flatten: () => void (this.started && this.out.orders.push({ kind: 'flat', side: 'sell', qty: 0 })),
      cancelAll: () => void (this.started && this.out.orders.push({ kind: 'cancel', side: 'sell', qty: 0 })),
      position: () => ({ ...this.pos }),
      now: () => this.clock,
      market: Object.freeze({ ...market }),
      ta: Object.freeze({ sma: I.sma, ema: I.ema, wma: I.wma, rma: I.rma, hma: I.hma, stdev: I.stdev, rsi: I.rsi, macd: I.macd, bollinger: I.bollinger, atr: I.atr, highest: I.highest, lowest: I.lowest, stochastic: I.stochastic, adx: I.adx, zscore: I.zscore, linregSlope: I.linregSlope }),
      stop: (why = 'the script ended itself') => this.halt(String(why)),
      // at most one a second, and none for bars of the past
      alert: (...x: unknown[]) => {
        if (!this.started || this.out.alerts.length >= CAP.alerts || this.clock - this.lastAlert < 1000) return;
        this.lastAlert = this.clock;
        this.out.alerts.push(x.map(str).join(' ').slice(0, 200));
      },
      ticks: (n = CAP.ticks) => {
        const t = this.recent.slice(-Math.max(1, Math.min(CAP.ticks, Math.floor(+n) || CAP.ticks)));
        return { time: t.map((q) => q.time), price: t.map((q) => q.price), size: t.map((q) => q.size), delta: t.map((q) => (q.side === 'buy' ? q.size : -q.size)) };
      },
      book: () => this.lastBook,
    };
    // in a block of its own a script may use our names for its own variables
    compile(NAMES, `"use strict";{${code}
}`)(...NAMES.map((n) => api[n]));
  }

  info(): ScriptInfo {
    return { lines: this.lines, params: this.params, bars: [...new Set(this.subs.map((s) => s.name))] };
  }

  private log(x: string) {
    if (this.out.logs.length < CAP.logs) this.out.logs.push(x.slice(0, 300));
  }
  private halt(why: string) {
    if (!this.stopped) this.stopped = this.out.stopped = why;
  }
  private call(f: () => void) {
    if (this.stopped) return;
    try {
      f();
    } catch (e: any) {
      const at = /<anonymous>:(\d+)/.exec(String(e?.stack ?? ''));
      this.log(`error${at ? ` in line ${Math.max(1, +at[1] - 2)}` : ''}: ${e?.message ?? e}`);
      if (++this.errors >= MAX_ERRORS) this.halt(`stopped after ${MAX_ERRORS} errors`);
    }
  }

  /**
   * Finished bars from history, oldest first, per bar length, and the bar still forming. Handlers run over them
   * (orders are ignored there); trades up to `until` are already in the forming bar.
   */
  start(history: Record<string, { bars: SBar[]; forming?: SBar; until: number }>) {
    // all bar lengths together, in the order the bars finished
    const all = this.subs.flatMap((s) => (history[s.name]?.bars ?? []).map((b) => ({ s, b })));
    all.sort((x, y) => x.b.time + x.s.ms - (y.b.time + y.s.ms));
    for (const { s, b } of all) this.finish(s, { ...b, past: true });
    for (const s of this.subs) {
      const h = history[s.name];
      if (!h?.forming) continue;
      s.cur = { ...h.forming, past: false };
      s.ignoreBefore = h.until;
    }
    this.started = true;
  }

  private finish(s: BarSub, b: SBar) {
    s.bars.push(b);
    if (s.bars.length > 2000) s.bars.splice(0, 500);
    if (b.past) {
      this.clock = b.time + s.ms;
      this.last = b.close;
    }
    this.call(() => s.fn(b, s.bars));
  }

  trade(t: STrade) {
    this.recent.push(t);
    if (this.recent.length > CAP.ticks * 1.2) this.recent.splice(0, this.recent.length - CAP.ticks);
    this.clock = Math.max(this.clock, t.time);
    this.last = t.price;
    for (const s of this.subs) {
      if (t.time <= s.ignoreBefore) continue;
      const start = Math.floor(t.time / s.ms) * s.ms;
      if (s.cur && start > s.cur.time) {
        const done = s.cur;
        s.cur = null;
        this.finish(s, done);
      }
      const d = t.side === 'buy' ? t.size : -t.size;
      if (!s.cur) s.cur = { time: start, open: t.price, high: t.price, low: t.price, close: t.price, volume: t.size, delta: d, past: false };
      else if (start === s.cur.time) {
        s.cur.high = Math.max(s.cur.high, t.price);
        s.cur.low = Math.min(s.cur.low, t.price);
        s.cur.close = t.price;
        s.cur.volume += t.size;
        s.cur.delta += d;
      }
    }
    for (const f of this.tradeFns) this.call(() => f(t));
  }

  book(b: SBook) {
    this.lastBook = b;
    this.clock = Math.max(this.clock, b.time);
    for (const f of this.bookFns) this.call(() => f(b));
  }

  tick(now: number, pos?: { qty: number; avg: number; equity: number }) {
    this.clock = Math.max(this.clock, now);
    if (pos) this.pos = pos;
    for (const s of this.subs)
      // late trades get a second before a bar counts as finished
      if (s.cur && this.clock >= s.cur.time + s.ms + 1000) {
        const done = s.cur;
        s.cur = null;
        s.ignoreBefore = done.time + s.ms - 1;
        this.finish(s, done);
      }
    for (const t of this.timers) {
      if (this.clock < t.next) continue;
      t.next = this.clock + t.ms;
      this.call(t.fn);
    }
  }

  drain(): ScriptOut {
    const o = this.out;
    this.out = { points: [], marks: [], logs: [], orders: [], alerts: [] };
    return o;
  }
}

export const EXAMPLES: Record<string, string> = {
  'Delta over the last seconds': `// Taker buys minus taker sells over the last N seconds
const secs = param('seconds', 30, { min: 1, max: 600 });
const d = line('delta');
let list = [], sum = 0;

onTrade(t => {
  const v = t.side === 'buy' ? t.size : -t.size;
  list.push([t.time, v]);
  sum += v;
});

every(500, () => {
  while (list.length && list[0][0] < now() - secs * 1000) sum -= list.shift()[1];
  d.add(sum);
});
`,
  'Alert on one-sided trading into a thin book': `// Alerts when taker delta is strongly one-sided while the book in front of it is thin.
// A filter to start from, not a signal that has been shown to work.
const n = param('trades', 300, { min: 20, max: 5000, step: 10 });
const share = param('delta share %', 60, { min: 10, max: 100, step: 5 });
const thin = param('book share %', 35, { min: 5, max: 50, step: 5 });
const d = line('delta share %');

every(500, () => {
  const t = ticks(n), b = book();
  if (t.size.length < n || !b) return;
  const sum = a => a.reduce((x, y) => x + y, 0);
  const p = 100 * sum(t.delta) / sum(t.size);
  d.add(p);
  const bid = sum(b.bids.map(x => x[1])), ask = sum(b.asks.map(x => x[1]));
  const front = 100 * (p > 0 ? ask : bid) / (bid + ask);   // resting size the aggressors trade into
  if (Math.abs(p) >= share && front <= thin) {
    alert(p > 0 ? 'buying' : 'selling', 'into a thin book: delta', p.toFixed(0) + '%');
    mark('thin', { side: p > 0 ? 'buy' : 'sell' });
  }
});
`,
  'Book imbalance': `// Share of resting size on the bid side, near the touch
const levels = param('levels', 10, { min: 1, max: 20, step: 1 });
const share = line('bid share %');
let book = null;

onBook(b => { book = b; });

every(500, () => {
  if (!book) return;
  const sum = side => side.slice(0, levels).reduce((a, x) => a + x[1], 0);
  const b = sum(book.bids), a = sum(book.asks);
  if (a + b > 0) share.add(100 * b / (a + b));
});
`,
  'Moving averages with marks': `// Two averages over price; a mark where they cross
const fast = param('fast', 9, { min: 2, max: 200, step: 1 });
const slow = param('slow', 21, { min: 2, max: 400, step: 1 });
const f = line('fast', { pane: 'price', color: '#33e1c2' });
const s = line('slow', { pane: 'price', color: '#f5b544' });

onBar('1m', (bar, bars) => {
  const c = bars.map(b => b.close);
  const F = ta.ema(c, fast), S = ta.ema(c, slow), n = c.length - 1;
  f.add(F[n]);
  s.add(S[n]);
  if (n < slow + 1) return;
  if (F[n - 1] <= S[n - 1] && F[n] > S[n]) mark('up', { side: 'buy', price: bar.low });
  if (F[n - 1] >= S[n - 1] && F[n] < S[n]) mark('down', { side: 'sell', price: bar.high });
});
`,
  'Breakout on the simulated account': `// An illustration of simulated orders, not a strategy that has been shown to work.
// Buys a new high of the last N minutes, sells a new low, with a stop and a target.
const look = param('minutes', 30, { min: 5, max: 500, step: 1 });
const risk = param('stop %', 0.3, { min: 0.05, max: 5, step: 0.05 });
const size = param('size', 0.01, { min: 0.001, max: 10, step: 0.001 });
const hi = line('high', { pane: 'price', color: '#2fd6a0' });
const lo = line('low', { pane: 'price', color: '#ff5470' });

onBar('1m', (bar, bars) => {
  const before = bars.slice(-look - 1, -1);
  if (before.length < look) return;
  const H = Math.max(...before.map(b => b.high));
  const L = Math.min(...before.map(b => b.low));
  hi.add(H);
  lo.add(L);
  if (bar.past || position().qty !== 0) return;
  if (bar.close > H) {
    buy(size, { stopLoss: bar.close * (1 - risk / 100), target: bar.close * (1 + 2 * risk / 100) });
    mark('buy', { side: 'buy' });
  } else if (bar.close < L) {
    sell(size, { stopLoss: bar.close * (1 + risk / 100), target: bar.close * (1 - 2 * risk / 100) });
    mark('sell', { side: 'sell' });
  }
});
`,
};

export const API_DOC: [string, string][] = [
  ['param(name, default, {min, max, step})', 'a number you can change above the chart'],
  ['line(name, {pane, color})', 'a line; line.add(value) adds a point now. pane "price" draws over price'],
  ['mark(text, {price, side, time})', 'a mark on the chart; side is "buy" or "sell"'],
  ['log(…)', 'writes to the log below'],
  ['onTrade(t => …)', 't.time, t.price, t.size, t.side (aggressor: "buy" or "sell")'],
  ['onBook(b => …)', 'ten times a second: b.bid, b.ask, b.bids and b.asks as [price, size], 20 levels'],
  ['onBar("1m", (bar, bars) => …)', 'each finished bar: time, open, high, low, close, volume, delta, past. Lengths 5s … 1d; from 1m on it starts with 500 past bars'],
  ['every(ms, () => …)', 'a timer, 100 ms at the fastest'],
  ['buy(size, {limit, stop, target, stopLoss})', 'order on the SIMULATED account, only with "SIM orders" ticked; also sell(…), flatten(), cancelAll()'],
  ['position()', 'qty, avg, equity of the simulated account'],
  ['alert(…)', 'sound, message and an entry in the alert log, at most one a second'],
  ['ticks(n)', 'the last n trades (5000 at most) as arrays: time, price, size, delta (signed size); usable with ta'],
  ['book()', 'the latest order book, as in onBook, or null'],
  ['ta.sma(array, n) …', 'sma, ema, wma, rma, hma, stdev, rsi, macd, bollinger, atr, highest, lowest, stochastic, adx, zscore, linregSlope'],
  ['now(), market, stop(why)', 'market time in ms; market.symbol, market.tick, market.lot; end the script'],
];
