/**
 * Footprint / cluster engine.
 *
 * Every bar — whatever its construction rule — records traded volume at each
 * price row split by aggressor: `bid` = volume executed at the bid (sell
 * aggressor), `ask` = volume executed at the ask (buy aggressor). This is
 * the "Bid x Ask" footprint of Sierra Chart Numbers Bars / MotiveWave Volume
 * Imprint / DeepCharts Deep Print.
 */
import type { TradeStore } from './tradeStore';

export type BarType = 'time' | 'tick' | 'volume' | 'range' | 'rangemet' | 'renko' | 'flexrenko' | 'alignedrenko' | 'delta' | 'reversal' | 'pricechange';

export interface BarSpec {
  type: BarType;
  /** time: ms · tick: trades · volume: base qty · range/renko/reversal: ticks · delta: |delta| · pricechange: changes */
  value: number;
  /** flexrenko: trend / reversal offset in ticks (0 ≤ offset < value) */
  trendOff?: number;
  revOff?: number;
}

export interface FPLevel {
  /** sell-aggressor volume (hit the bid) */
  bid: number;
  /** buy-aggressor volume (lifted the ask) */
  ask: number;
  bt: number; // trades at bid
  at: number; // trades at ask
}

export class FPBar {
  t0: number;
  t1: number;
  o: number; // all OHLC in raw price index (pi)
  h: number;
  l: number;
  c: number;
  vol = 0;
  buy = 0;
  sell = 0;
  trades = 0;
  /** running delta extremes inside the bar */
  maxDelta = 0;
  minDelta = 0;
  /** DeepCharts COT H: cumulative delta since the bar last made a new low; COT L: since its last new high.
   *  (= Sierra "Low Pullback Ask/Bid Vol Diff" and "High Pullback Ask/Bid Vol Diff" respectively.) */
  cotHigh = 0;
  cotLow = 0;
  /**
   * Sierra Chart "Pullback Column": volume at price accumulated since the developing bar last made
   * a new high or new low (reset on each new extreme and on a new bar). Only kept for the developing
   * bar — released when the bar closes. `pbFrom` says which extreme started the current pullback.
   */
  pb: Map<number, FPLevel> | null = new Map();
  pbFrom: 'open' | 'high' | 'low' = 'open';
  levels = new Map<number, FPLevel>();
  closed = false;
  /** cumulative delta at bar close (session/all, set by engine) */
  cvd = 0;
  /** renko bars: brick direction */
  dir = 0;
  /** renko bars: nominal open and close of the finished brick (NaN otherwise) */
  bo = NaN;
  bc = NaN;
  /** the bar has reached its target: the next trade opens a new one */
  done = false;
  /** price changes inside the bar (trades at another price than the trade before) */
  changes = 0;
  /** volume traded on up ticks / down ticks (an unchanged price keeps the previous direction) */
  up = 0;
  down = 0;
  /** extremes of the cumulative delta during the bar */
  cvdH = -Infinity;
  cvdL = Infinity;
  /** cumulative (trades at ask − trades at bid) and cumulative (up − down volume) at the close */
  cvdT = 0;
  cvdUD = 0;
  /** when the bar's high / low last traded, and when its delta extremes were reached */
  highT: number;
  lowT: number;
  maxDeltaT: number;
  minDeltaT: number;
  /** volume at the bid and at the ask on the exact highest / lowest tick of the bar */
  hiBid = 0;
  hiAsk = 0;
  loBid = 0;
  loAsk = 0;

  constructor(ts: number, pi: number) {
    this.t0 = this.t1 = ts;
    this.highT = this.lowT = this.maxDeltaT = this.minDeltaT = ts;
    this.o = this.h = this.l = this.c = pi;
  }

  get delta() {
    return this.buy - this.sell;
  }

  add(ts: number, pi: number, row: number, size: number, side: number) {
    this.t1 = ts;
    if (pi < this.l) {
      this.cotHigh = 0;
      if (this.pb) this.pb.clear();
      this.pbFrom = 'low';
    }
    if (pi > this.h) {
      this.cotLow = 0;
      if (this.pb) this.pb.clear();
      this.pbFrom = 'high';
    }
    const sd = side > 0 ? size : -size;
    this.cotHigh += sd;
    this.cotLow += sd;
    if (pi > this.h) {
      this.h = pi;
      this.hiBid = this.hiAsk = 0;
    }
    if (pi < this.l) {
      this.l = pi;
      this.loBid = this.loAsk = 0;
    }
    if (pi === this.h) {
      this.highT = ts;
      if (side > 0) this.hiAsk += size;
      else this.hiBid += size;
    }
    if (pi === this.l) {
      this.lowT = ts;
      if (side > 0) this.loAsk += size;
      else this.loBid += size;
    }
    this.c = pi;
    this.vol += size;
    this.trades++;
    let lv = this.levels.get(row);
    if (!lv) this.levels.set(row, (lv = { bid: 0, ask: 0, bt: 0, at: 0 }));
    if (side > 0) {
      this.buy += size;
      lv.ask += size;
      lv.at++;
    } else {
      this.sell += size;
      lv.bid += size;
      lv.bt++;
    }
    if (this.pb) {
      let pl = this.pb.get(row);
      if (!pl) this.pb.set(row, (pl = { bid: 0, ask: 0, bt: 0, at: 0 }));
      if (side > 0) {
        pl.ask += size;
        pl.at++;
      } else {
        pl.bid += size;
        pl.bt++;
      }
    }
    const d = this.buy - this.sell;
    if (d > this.maxDelta) ((this.maxDelta = d), (this.maxDeltaT = ts));
    if (d < this.minDelta) ((this.minDelta = d), (this.minDeltaT = ts));
  }
}

export interface FootprintOptions {
  spec: BarSpec;
  tick: number;
  /** ticks per footprint row (price grouping) */
  group: number;
  maxBars?: number;
  /** min/max trade size filter (Sierra "volume filtering", MotiveWave min/max trade size) */
  minSize?: number;
  maxSize?: number;
  /** cumulative delta reset period in ms (e.g. 86400000 for daily, UTC aligned); 0 = never */
  cvdResetMs?: number;
}

export class FootprintEngine {
  opts: Required<FootprintOptions>;
  bars: FPBar[] = [];
  version = 0;
  private cvd = 0;
  private cvdPeriod = -1;
  private cvdT = 0;
  private cvdUD = 0;
  private lastPi = NaN;
  private tickDir = 0;
  /** renko: nominal open of the running brick if the trend goes on / turns, and the trend */
  private rk: { dir: number; trend: number; rev: number } | null = null;

  constructor(o: FootprintOptions) {
    this.opts = { maxBars: 2000, minSize: 0, maxSize: 0, cvdResetMs: 0, ...o };
  }

  get last(): FPBar | undefined {
    return this.bars[this.bars.length - 1];
  }

  row(pi: number) {
    const g = this.opts.group;
    return g <= 1 ? pi : Math.floor(pi / g) * g;
  }

  private open(ts: number, pi: number) {
    const b = new FPBar(ts, pi);
    this.bars.push(b);
    if (this.bars.length > this.opts.maxBars) this.bars.shift();
    return b;
  }

  private closeBar(b: FPBar) {
    b.closed = true;
    b.pb = null; // pullback column only exists for the developing bar
  }

  /*
   * Renko (Sierra rules): a trend brick completes `value` ticks beyond its nominal open — the previous close, moved
   * back inside the previous brick by the trend offset; a reversal brick opens at the previous brick's open, moved
   * towards its close by the reversal offset, and completes `value` ticks the other way. With both offsets 0 that is
   * the classic brick: one size to go on, two to turn. "Aligned" starts on a multiple of the size.
   */
  private targets() {
    const { dir, trend, rev } = this.rk!;
    const N = this.opts.spec.value;
    return dir < 0 ? { up: rev + N, dn: trend - N } : { up: trend + N, dn: rev - N };
  }
  private brickReached(pi: number) {
    if (!this.rk) return false;
    const t = this.targets();
    return pi >= t.up || pi <= t.dn;
  }
  private brickPassed(pi: number) {
    if (!this.rk) return false;
    const t = this.targets();
    return pi > t.up || pi < t.dn;
  }
  /** record the finished brick; a jump over several bricks (no trades inside them) leaves only the state behind */
  private finishBrick(b: FPBar, pi: number) {
    const N = this.opts.spec.value,
      flex = this.opts.spec.type === 'flexrenko',
      clamp = (x = 0) => (flex ? Math.max(0, Math.min(N - 1, Math.round(x))) : 0),
      to = clamp(this.opts.spec.trendOff),
      ro = clamp(this.opts.spec.revOff);
    let first = true;
    for (let guard = 0; guard < 10_000; guard++) {
      const t = this.targets();
      // after the first brick only bricks that lie fully behind the price count as passed
      const d = first ? (pi >= t.up ? 1 : pi <= t.dn ? -1 : 0) : pi > t.up ? 1 : pi < t.dn ? -1 : 0;
      if (!d) break;
      const close = d > 0 ? t.up : t.dn,
        open = close - d * N;
      if (first) {
        b.dir = d;
        b.bo = open;
        b.bc = close;
        b.done = true;
        first = false;
      }
      this.rk = { dir: d, trend: close - d * to, rev: open + d * ro };
    }
  }

  /** feed one trade; returns true when a new bar was started */
  onTrade(ts: number, price: number, size: number, side: number): boolean {
    const { minSize, maxSize, spec, tick } = this.opts;
    if (minSize > 0 && size < minSize) return false;
    if (maxSize > 0 && size > maxSize) return false;
    const pi = Math.round(price / tick);
    const row = this.row(pi);
    let b = this.last;
    let started = false;

    // cumulative delta reset
    if (this.opts.cvdResetMs > 0) {
      const p = Math.floor(ts / this.opts.cvdResetMs);
      if (p !== this.cvdPeriod) {
        this.cvdPeriod = p;
        this.cvd = this.cvdT = this.cvdUD = 0;
      }
    }

    if (!b || b.closed) {
      b = this.open(spec.type === 'time' ? alignTime(ts, spec.value) : ts, pi);
      started = true;
    } else {
      switch (spec.type) {
        case 'time': {
          const t0 = alignTime(ts, spec.value);
          if (t0 > b.t0) {
            this.closeBar(b);
            b = this.open(t0, pi);
            started = true;
          }
          break;
        }
        case 'tick':
          if (b.trades >= spec.value) {
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        case 'volume':
          if (b.vol >= spec.value) {
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        case 'delta':
          if (Math.abs(b.delta) >= spec.value) {
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        case 'range': {
          // Standard range bar: a bar's high-low may not exceed `value` ticks.
          const nh = Math.max(b.h, pi),
            nl = Math.min(b.l, pi);
          if (nh - nl > spec.value) {
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        }
        case 'rangemet':
          // Sierra "new bar on range met": the trade that completes the range still belongs to the bar
          if (b.h - b.l >= spec.value) {
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        case 'pricechange':
          if (pi !== this.lastPi && b.changes >= spec.value) {
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        case 'renko':
        case 'alignedrenko':
        case 'flexrenko':
          // a brick that was passed in one jump closes without this trade, one that was reached exactly included it
          if (b.done || this.brickPassed(pi)) {
            if (!b.done) this.finishBrick(b, pi);
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        case 'reversal': {
          // new bar when price reverses `value` ticks from the bar's extreme in the bar's direction
          const R = spec.value;
          const up = b.c >= b.o;
          if ((up && b.h - pi >= R) || (!up && pi - b.l >= R)) {
            this.closeBar(b);
            b = this.open(ts, pi);
            started = true;
          }
          break;
        }
      }
    }
    if (started && isRenko(spec.type) && !this.rk) {
      const o = spec.type === 'alignedrenko' ? Math.round(pi / spec.value) * spec.value : pi;
      this.rk = { dir: 0, trend: o, rev: o };
    }
    b.add(ts, pi, row, size, side);
    if (isRenko(spec.type) && !b.done && this.brickReached(pi)) this.finishBrick(b, pi);
    if (pi !== this.lastPi) {
      if (isFinite(this.lastPi)) {
        this.tickDir = pi > this.lastPi ? 1 : -1;
        b.changes++;
      }
      this.lastPi = pi;
    }
    if (this.tickDir > 0) b.up += size;
    else if (this.tickDir < 0) b.down += size;
    this.cvd += side > 0 ? size : -size;
    this.cvdT += side > 0 ? 1 : -1;
    this.cvdUD += this.tickDir * size;
    b.cvd = this.cvd;
    b.cvdT = this.cvdT;
    b.cvdUD = this.cvdUD;
    if (this.cvd > b.cvdH) b.cvdH = this.cvd;
    if (this.cvd < b.cvdL) b.cvdL = this.cvd;
    this.version++;
    return started;
  }

  /** deterministic rebuild from the trade store (all bars recomputed) */
  rebuild(store: TradeStore, fromTs = 0) {
    this.bars = [];
    this.cvd = this.cvdT = this.cvdUD = 0;
    this.cvdPeriod = -1;
    this.lastPi = NaN;
    this.tickDir = 0;
    this.rk = null;
    const k0 = fromTs ? store.lowerBound(fromTs) : 0;
    store.forEach((ts, p, s, sd) => this.onTrade(ts, p, s, sd), k0);
    this.version++;
  }

  setOptions(o: Partial<FootprintOptions>) {
    this.opts = { ...this.opts, ...o };
  }
}

export const isRenko = (t: BarType) => t === 'renko' || t === 'flexrenko' || t === 'alignedrenko';

export function alignTime(ts: number, ms: number) {
  return Math.floor(ts / ms) * ms;
}

// ───────────────────────── analysis primitives ─────────────────────────

export function sortedRows(b: FPBar): number[] {
  return [...b.levels.keys()].sort((a, c) => a - c);
}

export function pocRow(levels: Map<number, FPLevel>): number {
  let best = NaN,
    bv = -1;
  for (const [r, l] of levels) {
    const v = l.bid + l.ask;
    if (v > bv || (v === bv && r < best)) {
      bv = v;
      best = r;
    }
  }
  return best;
}

/**
 * Value area: start at POC, repeatedly add the adjacent row (above or below)
 * with the greater volume until `pct` of total volume is enclosed.
 * Rows are spaced by `step` (the footprint grouping in ticks).
 */
export function valueArea(vols: Map<number, number>, pct = 0.7, step = 1): { poc: number; vah: number; val: number } {
  let total = 0,
    poc = NaN,
    pv = -1;
  for (const [r, v] of vols) {
    total += v;
    if (v > pv) {
      pv = v;
      poc = r;
    }
  }
  if (!isFinite(poc)) return { poc: NaN, vah: NaN, val: NaN };
  const keys = [...vols.keys()];
  const min = Math.min(...keys),
    max = Math.max(...keys);
  let hi = poc,
    lo = poc,
    acc = pv;
  const target = total * pct;
  while (acc < target && (hi < max || lo > min)) {
    const up = hi < max ? vols.get(hi + step) ?? 0 : -1;
    const dn = lo > min ? vols.get(lo - step) ?? 0 : -1;
    if (up >= dn) {
      hi += step;
      acc += Math.max(up, 0);
    } else {
      lo -= step;
      acc += Math.max(dn, 0);
    }
  }
  return { poc, vah: hi, val: lo };
}

export interface Imbalance {
  row: number;
  side: 'buy' | 'sell';
  ratio: number;
}

export interface ImbalanceOptions {
  /** e.g. 3 = 300% */
  ratio: number;
  /** minimum dominant-side volume for an imbalance to count */
  minVol: number;
  /** treat zero opposite volume as 1 (Sierra "ratios with zeros as ones") */
  zerosAsOnes: boolean;
  /** row step in ticks */
  step: number;
  /** nothing at all on the opposite side counts as an imbalance (only inside the bar's range) */
  zeroCounts?: boolean;
}

/**
 * Diagonal imbalances (the industry-standard footprint comparison):
 *   buy  imbalance at row r: ask[r] vs bid[r - step]
 *   sell imbalance at row r: bid[r] vs ask[r + step]
 */
export function diagonalImbalances(b: FPBar, o: ImbalanceOptions): Imbalance[] {
  const out: Imbalance[] = [];
  const lowRow = Math.floor(b.l / o.step) * o.step,
    highRow = Math.floor(b.h / o.step) * o.step;
  for (const [r, l] of b.levels) {
    // buy side
    if (l.ask >= o.minVol && l.ask > 0) {
      const below = b.levels.get(r - o.step)?.bid ?? 0;
      const denom = below > 0 ? below : o.zerosAsOnes ? 1 : 0;
      if (denom > 0 ? l.ask / denom >= o.ratio : o.zeroCounts && r > lowRow) out.push({ row: r, side: 'buy', ratio: denom > 0 ? l.ask / denom : Infinity });
    }
    if (l.bid >= o.minVol && l.bid > 0) {
      const above = b.levels.get(r + o.step)?.ask ?? 0;
      const denom = above > 0 ? above : o.zerosAsOnes ? 1 : 0;
      if (denom > 0 ? l.bid / denom >= o.ratio : o.zeroCounts && r < highRow) out.push({ row: r, side: 'sell', ratio: denom > 0 ? l.bid / denom : Infinity });
    }
  }
  return out.sort((a, c) => a.row - c.row);
}

/** horizontal (same-row) imbalance: ask[r] vs bid[r] */
export function horizontalImbalances(b: FPBar, o: ImbalanceOptions): Imbalance[] {
  const out: Imbalance[] = [];
  for (const [r, l] of b.levels) {
    const a = l.ask,
      bd = l.bid;
    if (a >= o.minVol) {
      const d = bd > 0 ? bd : o.zerosAsOnes ? 1 : 0;
      if (d > 0 && a / d >= o.ratio) out.push({ row: r, side: 'buy', ratio: a / d });
    }
    if (bd >= o.minVol) {
      const d = a > 0 ? a : o.zerosAsOnes ? 1 : 0;
      if (d > 0 && bd / d >= o.ratio) out.push({ row: r, side: 'sell', ratio: bd / d });
    }
  }
  return out.sort((a, c) => a.row - c.row);
}

export interface StackedZone {
  side: 'buy' | 'sell';
  from: number;
  to: number;
  count: number;
}

/** runs of >= n consecutive rows imbalanced on the same side */
export function stackedImbalances(imbs: Imbalance[], n: number, step: number): StackedZone[] {
  const zones: StackedZone[] = [];
  for (const side of ['buy', 'sell'] as const) {
    const rows = imbs.filter((i) => i.side === side).map((i) => i.row).sort((a, b) => a - b);
    let start = NaN,
      prev = NaN,
      cnt = 0;
    const flush = () => {
      if (cnt >= n) zones.push({ side, from: start, to: prev, count: cnt });
    };
    for (const r of rows) {
      if (cnt > 0 && r === prev + step) {
        cnt++;
        prev = r;
      } else {
        flush();
        start = prev = r;
        cnt = 1;
      }
    }
    flush();
  }
  return zones;
}

/**
 * Unfinished auction (Sierra: "nonzero bid & ask at high/low"): the extreme
 * row traded on BOTH sides, i.e. the auction did not complete there.
 */
export function unfinishedAuction(b: FPBar, group: number): { high: boolean; low: boolean } {
  const g = Math.max(1, group);
  const hr = Math.floor(b.h / g) * g,
    lr = Math.floor(b.l / g) * g;
  const H = b.levels.get(g <= 1 ? b.h : hr),
    L = b.levels.get(g <= 1 ? b.l : lr);
  return { high: !!H && H.bid > 0 && H.ask > 0, low: !!L && L.bid > 0 && L.ask > 0 };
}

/** the same on the exact highest and lowest tick, whatever the row size */
export function unfinishedTick(b: FPBar): { high: boolean; low: boolean } {
  return { high: b.hiBid > 0 && b.hiAsk > 0, low: b.loBid > 0 && b.loAsk > 0 };
}

export interface FlowSignal {
  kind: 'absorption' | 'exhaustion' | 'delta-divergence';
  side: 'buy' | 'sell';
  row: number;
  detail: string;
}

/**
 * HEURISTIC signals (not direct observation):
 * - absorption: heavy aggressive volume at an extreme row that failed to
 *   push price further — the bar closes back away from that extreme.
 * - exhaustion: very thin aggressive volume at the extreme row (auction ran out of participants):
 *   at most `exhaustMax`, or — with `exhaustFrac` — shrinking over the last three rows to at most
 *   that share of an average row, in a bar that closes in the other half of its range.
 * - delta divergence: bar closes up with negative delta, or down with positive delta.
 */
export function flowSignals(
  b: FPBar,
  o: { group: number; absorbMult: number; exhaustMax: number; closeFrac: number; exhaustFrac?: number },
): FlowSignal[] {
  const out: FlowSignal[] = [];
  if (b.levels.size < 3) return out;
  const g = Math.max(1, o.group);
  const rows = sortedRows(b);
  const avg = b.vol / rows.length;
  const range = b.h - b.l || 1;
  const closePos = (b.c - b.l) / range; // 0 = closed at low, 1 = at high
  const lowRow = rows[0],
    highRow = rows[rows.length - 1];
  const L = b.levels.get(lowRow)!,
    H = b.levels.get(highRow)!;
  // sellers absorbed at the low: big bid volume at/near low, close in upper part
  const lowSell = L.bid + (b.levels.get(lowRow + g)?.bid ?? 0);
  if (lowSell >= o.absorbMult * avg && closePos >= 1 - o.closeFrac)
    out.push({ kind: 'absorption', side: 'sell', row: lowRow, detail: `sell ${lowSell.toFixed(2)} absorbed at low; close ${(closePos * 100).toFixed(0)}% of range` });
  const highBuy = H.ask + (b.levels.get(highRow - g)?.ask ?? 0);
  if (highBuy >= o.absorbMult * avg && closePos <= o.closeFrac)
    out.push({ kind: 'absorption', side: 'buy', row: highRow, detail: `buy ${highBuy.toFixed(2)} absorbed at high; close ${(closePos * 100).toFixed(0)}% of range` });
  if (o.exhaustFrac && rows.length >= 5) {
    const thin = (side: 'ask' | 'bid', row: number, step: number, avgSide: number) => {
      const at = (k: number) => b.levels.get(row + k * step)?.[side] ?? 0;
      return at(0) > 0 && at(0) < at(1) && at(1) < at(2) && at(0) <= o.exhaustFrac! * avgSide;
    };
    if (closePos <= 0.5 && thin('ask', highRow, -g, b.buy / rows.length)) out.push({ kind: 'exhaustion', side: 'buy', row: highRow, detail: `buying dried up to ${H.ask.toFixed(3)} at the high` });
    if (closePos >= 0.5 && thin('bid', lowRow, g, b.sell / rows.length)) out.push({ kind: 'exhaustion', side: 'sell', row: lowRow, detail: `selling dried up to ${L.bid.toFixed(3)} at the low` });
  }
  if (H.ask > 0 && H.ask <= o.exhaustMax && b.c < b.h) out.push({ kind: 'exhaustion', side: 'buy', row: highRow, detail: `only ${H.ask} bought at high` });
  if (L.bid > 0 && L.bid <= o.exhaustMax && b.c > b.l) out.push({ kind: 'exhaustion', side: 'sell', row: lowRow, detail: `only ${L.bid} sold at low` });
  if (b.c > b.o && b.delta < 0) out.push({ kind: 'delta-divergence', side: 'sell', row: b.c, detail: `up bar, delta ${b.delta.toFixed(2)}` });
  if (b.c < b.o && b.delta > 0) out.push({ kind: 'delta-divergence', side: 'buy', row: b.c, detail: `down bar, delta +${b.delta.toFixed(2)}` });
  return out;
}

/** Naked POCs: bar POCs not yet revisited by any later bar's range. */
export function nakedPocs(bars: FPBar[]): { barIndex: number; row: number }[] {
  const out: { barIndex: number; row: number }[] = [];
  let minLowAfter = Infinity,
    maxHighAfter = -Infinity;
  for (let i = bars.length - 1; i >= 0; i--) {
    const p = pocRow(bars[i].levels);
    if (isFinite(p) && !(p >= minLowAfter && p <= maxHighAfter)) out.push({ barIndex: i, row: p });
    minLowAfter = Math.min(minLowAfter, bars[i].l);
    maxHighAfter = Math.max(maxHighAfter, bars[i].h);
  }
  return out.reverse();
}

/** trades at ask minus trades at bid (DeepCharts Delta NT) */
export function deltaTrades(b: FPBar) {
  let a = 0,
    d = 0;
  for (const l of b.levels.values()) {
    a += l.at;
    d += l.bt;
  }
  return a - d;
}

/** row with the largest |ask − bid| (DeepCharts Delta POC) */
export function deltaPocRow(b: FPBar): number {
  let best = NaN,
    bv = -1;
  for (const [r, l] of b.levels) {
    const v = Math.abs(l.ask - l.bid);
    if (v > bv) {
      bv = v;
      best = r;
    }
  }
  return best;
}

/**
 * Imbalance-zone state (DeepCharts Imbalance Tracker): a BUY zone (support) is
 * "triggered" once a later bar trades below its low (or touches it, if
 * touchOnly); a SELL zone once a later bar trades above its high. Returns the
 * index of the triggering bar or -1 while the zone is fresh.
 */
export function zoneTrigger(bars: FPBar[], fromIdx: number, side: 'buy' | 'sell', lo: number, hi: number, touchOnly = false): number {
  for (let i = fromIdx + 1; i < bars.length; i++) {
    const b = bars[i];
    if (side === 'buy' ? (touchOnly ? b.l <= hi : b.l < lo) : touchOnly ? b.h >= lo : b.h > hi) return i;
  }
  return -1;
}

/** first later bar that trades beyond an unfinished high (above) or low (below); -1 if none yet */
export function uaRevisit(bars: FPBar[], fromIdx: number, which: 'high' | 'low'): number {
  const ref = which === 'high' ? bars[fromIdx].h : bars[fromIdx].l;
  for (let i = fromIdx + 1; i < bars.length; i++) if (which === 'high' ? bars[i].h > ref : bars[i].l < ref) return i;
  return -1;
}
