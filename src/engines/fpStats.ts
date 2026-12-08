/**
 * Per-bar footprint statistics: Sierra Chart "Numbers Bars Calculated Values" (names and formulas from its
 * documentation), DeepCharts Deep Stats and Volume/Delta Sprint. Prices in ticks unless stated.
 */
import { deltaTrades, pocRow, type FPBar, type FPLevel } from './footprint';

export interface FpStatDef {
  id: string;
  label: string;
  title: string;
  /** coloured by sign */
  signed?: boolean;
  fmt?: 'pct' | 'int' | 'price' | 'ms';
  /** depends on more than the bar itself */
  f: (b: FPBar, cx: { bars: FPBar[]; i: number; group: number }) => number;
}

const rows = (b: FPBar) => [...b.levels.keys()].sort((x, y) => x - y);
const sum = (b: FPBar, f: (l: FPLevel, r: number) => number) => {
  let s = 0;
  for (const [r, l] of b.levels) s += f(l, r);
  return s;
};
const median = (x: number[]) => {
  if (!x.length) return NaN;
  const v = x.sort((a, c) => a - c);
  return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};
const secs = (b: FPBar) => Math.max(1, (b.t1 - b.t0) / 1000);
const trades = (b: FPBar, side: 'at' | 'bt') => sum(b, (l) => l[side]);
const nonzero = (b: FPBar, side: 'ask' | 'bid') => {
  let s = 0,
    n = 0;
  for (const l of b.levels.values()) if (l[side] > 0) ((s += l[side]), n++);
  return n ? s / n : 0;
};
/** diagonal differences: ask at a row − bid one row below (rows that exist on at least one side) */
const diagonal = (b: FPBar, g: number, sign: 1 | -1) => {
  let s = 0;
  const seen = new Set<number>();
  for (const r of b.levels.keys()) {
    seen.add(r);
    seen.add(r + g);
  }
  for (const r of seen) {
    const d = (b.levels.get(r)?.ask ?? 0) - (b.levels.get(r - g)?.bid ?? 0);
    if (sign * d > 0) s += Math.abs(d);
  }
  return s;
};
/** finish: if the delta's high came after its low, delta − high, otherwise delta − low */
const finish = (b: FPBar) => (b.maxDeltaT >= b.minDeltaT ? b.delta - b.maxDelta : b.delta - b.minDelta);
const overBars = (n: number, f: (b: FPBar) => number): FpStatDef['f'] => (_b, { bars, i }) => {
  let s = 0;
  for (let k = Math.max(0, i - n + 1); k <= i; k++) s += f(bars[k]);
  return s;
};

export const FP_STATS: FpStatDef[] = [
  { id: 'vol', label: 'Volume', title: 'Total volume', f: (b) => b.vol },
  { id: 'volChg', label: 'Volume chg', title: 'Volume minus the previous bar’s', signed: true, f: (b, c) => b.vol - (c.i ? c.bars[c.i - 1].vol : 0) },
  { id: 'cumVol', label: 'Day volume', title: 'Volume since the start of the UTC day, in the loaded bars', f: (b, { bars, i }) => {
    const day = Math.floor(b.t0 / 86_400_000);
    let s = 0;
    for (let k = i; k >= 0 && Math.floor(bars[k].t0 / 86_400_000) === day; k--) s += bars[k].vol;
    return s;
  } },
  { id: 'ask', label: 'Ask vol', title: 'Bought at the ask', f: (b) => b.buy },
  { id: 'bid', label: 'Bid vol', title: 'Sold at the bid', f: (b) => b.sell },
  { id: 'askPct', label: 'Ask %', title: 'Ask volume ÷ volume', fmt: 'pct', f: (b) => b.buy / b.vol },
  { id: 'bidPct', label: 'Bid %', title: 'Bid volume ÷ volume', fmt: 'pct', f: (b) => b.sell / b.vol },
  { id: 'domPct', label: 'Dominant %', title: 'Larger side ÷ volume; negative when the bid dominates', signed: true, fmt: 'pct', f: (b) => (b.buy >= b.sell ? b.buy : -b.sell) / b.vol },
  { id: 'delta', label: 'Delta', title: 'Ask volume − bid volume', signed: true, f: (b) => b.delta },
  { id: 'deltaPct', label: 'Delta %', title: 'Delta ÷ volume', signed: true, fmt: 'pct', f: (b) => b.delta / b.vol },
  { id: 'deltaChg', label: 'Delta chg', title: 'Delta minus the previous bar’s', signed: true, f: (b, c) => b.delta - (c.i ? c.bars[c.i - 1].delta : 0) },
  { id: 'posDelta', label: '+Δ total', title: 'Sum of the positive deltas of the rows', f: (b) => sum(b, (l) => Math.max(0, l.ask - l.bid)) },
  { id: 'negDelta', label: '−Δ total', title: 'Sum of the negative deltas of the rows', signed: true, f: (b) => sum(b, (l) => Math.min(0, l.ask - l.bid)) },
  { id: 'posDiag', label: '+Diagonal', title: 'Sum of positive (ask − bid one row below)', f: (b, c) => diagonal(b, c.group, 1) },
  { id: 'negDiag', label: '−Diagonal', title: 'Sum of the magnitudes of negative (ask − bid one row below)', f: (b, c) => diagonal(b, c.group, -1) },
  { id: 'maxDelta', label: 'Max Δ', title: 'Highest delta while the bar formed', signed: true, f: (b) => b.maxDelta },
  { id: 'minDelta', label: 'Min Δ', title: 'Lowest delta while the bar formed', signed: true, f: (b) => b.minDelta },
  { id: 'maxToClose', label: 'Max Δ→close', title: 'Highest delta − closing delta: buying given back', f: (b) => b.maxDelta - b.delta },
  { id: 'minToClose', label: 'Min Δ→close', title: 'Lowest delta − closing delta: selling given back', signed: true, f: (b) => b.minDelta - b.delta },
  { id: 'toExt', label: 'Δ to min/max', title: 'Delta ≥ 0: delta − lowest delta; delta < 0: delta − highest delta', signed: true, f: (b) => (b.delta >= 0 ? b.delta - b.minDelta : b.delta - b.maxDelta) },
  { id: 'finish', label: 'Δ finish', title: 'If the delta high came after its low: delta − high, otherwise delta − low', signed: true, f: finish },
  { id: 'finishPct', label: 'Δ finish %', title: '|Δ finish| ÷ that extreme', fmt: 'pct', f: (b) => {
    const e = Math.abs(b.maxDeltaT >= b.minDeltaT ? b.maxDelta : b.minDelta);
    return e > 0 ? Math.abs(finish(b)) / e : 0;
  } },
  { id: 'deltaTick', label: 'Δ / tick', title: 'Delta ÷ the bar’s range in ticks', signed: true, f: (b) => b.delta / Math.max(1, b.h - b.l) },
  { id: 'cvd', label: 'CVD', title: 'Cumulative delta since the UTC day start (or the first loaded trade)', signed: true, f: (b) => b.cvd },
  { id: 'cvdH', label: 'CVD high', title: 'Highest cumulative delta during the bar', signed: true, f: (b) => b.cvdH },
  { id: 'cvdL', label: 'CVD low', title: 'Lowest cumulative delta during the bar', signed: true, f: (b) => b.cvdL },
  { id: 'cvdMinus', label: 'CVD − Δ', title: 'Cumulative delta before this bar', signed: true, f: (b) => b.cvd - b.delta },
  { id: 'cotHigh', label: 'COT H', title: 'Delta since the bar’s last new low (Sierra: low pullback)', signed: true, f: (b) => b.cotHigh },
  { id: 'cotLow', label: 'COT L', title: 'Delta since the bar’s last new high (Sierra: high pullback)', signed: true, f: (b) => b.cotLow },
  { id: 'trades', label: 'Trades', title: 'Number of trades', fmt: 'int', f: (b) => b.trades },
  { id: 'dTrades', label: 'Δ Trades', title: 'Trades at the ask − trades at the bid', signed: true, fmt: 'int', f: deltaTrades },
  { id: 'cvdT', label: 'CVD trades', title: 'Cumulative Δ trades since the UTC day start', signed: true, fmt: 'int', f: (b) => b.cvdT },
  { id: 'avgTrade', label: 'Vol / trade', title: 'Volume ÷ number of trades', f: (b) => b.vol / b.trades },
  { id: 'avgAsk', label: 'Avg ask size', title: 'Average size of trades at the ask', f: (b) => b.buy / Math.max(1, trades(b, 'at')) },
  { id: 'avgBid', label: 'Avg bid size', title: 'Average size of trades at the bid', f: (b) => b.sell / Math.max(1, trades(b, 'bt')) },
  { id: 'up', label: 'Up-tick vol', title: 'Volume at a price above the previous different price', f: (b) => b.up },
  { id: 'down', label: 'Down-tick vol', title: 'Volume at a price below the previous different price', f: (b) => b.down },
  { id: 'upDown', label: 'Up − down', title: 'Up-tick volume − down-tick volume', signed: true, f: (b) => b.up - b.down },
  { id: 'cvdUD', label: 'CVD up/down', title: 'Cumulative up − down volume since the UTC day start', signed: true, f: (b) => b.cvdUD },
  { id: 'changes', label: 'Price chgs', title: 'Trades at another price than the trade before', fmt: 'int', f: (b) => b.changes },
  { id: 'volSec', label: 'Vol/s', title: 'Volume per second', f: (b) => b.vol / secs(b) },
  { id: 'askSec', label: 'Ask/s', title: 'Ask volume per second', f: (b) => b.buy / secs(b) },
  { id: 'bidSec', label: 'Bid/s', title: 'Bid volume per second', f: (b) => b.sell / secs(b) },
  { id: 'poc', label: 'POC', title: 'Price row with the most volume', fmt: 'price', f: (b) => pocRow(b.levels) },
  { id: 'pocVol', label: 'POC vol', title: 'Volume at the POC', f: (b) => {
    const l = b.levels.get(pocRow(b.levels));
    return l ? l.ask + l.bid : 0;
  } },
  { id: 'abovePoc', label: 'Vol > POC', title: 'Volume above the POC', f: (b) => {
    const p = pocRow(b.levels);
    return sum(b, (l, r) => (r > p ? l.ask + l.bid : 0));
  } },
  { id: 'belowPoc', label: 'Vol < POC', title: 'Volume below the POC', f: (b) => {
    const p = pocRow(b.levels);
    return sum(b, (l, r) => (r < p ? l.ask + l.bid : 0));
  } },
  { id: 'volRow', label: 'Vol / row', title: 'Average volume per traded price row', f: (b) => b.vol / Math.max(1, b.levels.size) },
  { id: 'askRow', label: 'Ask / row', title: 'Average ask volume per traded row', f: (b) => b.buy / Math.max(1, b.levels.size) },
  { id: 'bidRow', label: 'Bid / row', title: 'Average bid volume per traded row', f: (b) => b.sell / Math.max(1, b.levels.size) },
  { id: 'nzAsk', label: 'Avg ask ≠0', title: 'Average ask volume of rows that have any', f: (b) => nonzero(b, 'ask') },
  { id: 'nzBid', label: 'Avg bid ≠0', title: 'Average bid volume of rows that have any', f: (b) => nonzero(b, 'bid') },
  { id: 'medAsk', label: 'Median ask', title: 'Median ask volume across rows', f: (b) => median([...b.levels.values()].map((l) => l.ask)) },
  { id: 'medBid', label: 'Median bid', title: 'Median bid volume across rows', f: (b) => median([...b.levels.values()].map((l) => l.bid)) },
  { id: 'lowBid', label: 'Low bid %', title: 'Bid volume of the second-lowest row ÷ the lowest', fmt: 'pct', f: (b) => {
    const r = rows(b);
    const a = b.levels.get(r[0])?.bid ?? 0;
    return r.length > 1 && a > 0 ? (b.levels.get(r[1])?.bid ?? 0) / a : 0;
  } },
  { id: 'highAsk', label: 'High ask %', title: 'Ask volume of the second-highest row ÷ the highest', fmt: 'pct', f: (b) => {
    const r = rows(b);
    const a = b.levels.get(r[r.length - 1])?.ask ?? 0;
    return r.length > 1 && a > 0 ? (b.levels.get(r[r.length - 2])?.ask ?? 0) / a : 0;
  } },
  { id: 'range', label: 'Range', title: 'High − low in ticks', fmt: 'int', f: (b) => b.h - b.l },
  { id: 'dur', label: 'Duration', title: 'First to last trade', fmt: 'ms', f: (b) => b.t1 - b.t0 },
  { id: 'sinceHigh', label: 'Since high', title: 'From the last trade at the bar’s high to its close', fmt: 'ms', f: (b) => b.t1 - b.highT },
  { id: 'sinceLow', label: 'Since low', title: 'From the last trade at the bar’s low to its close', fmt: 'ms', f: (b) => b.t1 - b.lowT },
  { id: 'sprintV', label: 'Vol sprint 10', title: 'Volume of the last 10 bars (DeepCharts Volume Sprint)', f: overBars(10, (b) => b.vol) },
  { id: 'sprintD', label: 'Δ sprint 10', title: 'Delta of the last 10 bars (DeepCharts Delta Sprint)', signed: true, f: overBars(10, (b) => b.delta) },
];
export const FP_STAT = new Map(FP_STATS.map((s) => [s.id, s]));
export const FP_STATS_DEFAULT = ['vol', 'delta', 'deltaPct', 'cvd', 'maxDelta', 'minDelta', 'cotHigh', 'cotLow', 'trades', 'dTrades', 'volSec', 'dur'];

/** Statistics of finished bars are kept: they cannot change. One cache per engine (bars and grouping belong to it). */
export class FpStatCache {
  private m = new WeakMap<FPBar, Map<string, number>>();
  get(id: string, bars: FPBar[], i: number, group: number): number {
    const b = bars[i],
      d = FP_STAT.get(id);
    if (!b || !d) return NaN;
    if (!b.closed) return d.f(b, { bars, i, group });
    let x = this.m.get(b);
    if (!x) this.m.set(b, (x = new Map()));
    const k = `${id}|${group}`;
    let v = x.get(k);
    if (v === undefined) x.set(k, (v = d.f(b, { bars, i, group })));
    return v;
  }
}

// ── overlays ────────────────────────────────────────────────────────────────
export interface GapRun {
  side: 'buy' | 'sell';
  from: number;
  to: number;
  count: number;
}
/**
 * DeepCharts Auction Gap Tracker: runs of at least `minRun` adjacent rows inside the bar that traded on one side only
 * (the other side ≤ maxOpp). Buy gap = no sellers.
 */
export function auctionGaps(b: FPBar, step: number, o: { minRun: number; maxOpp: number; minVol: number }): GapRun[] {
  const out: GapRun[] = [];
  for (const side of ['buy', 'sell'] as const) {
    let run: number[] = [];
    const flush = () => {
      if (run.length >= o.minRun) out.push({ side, from: run[0], to: run[run.length - 1], count: run.length });
      run = [];
    };
    for (const r of rows(b)) {
      const l = b.levels.get(r)!;
      const own = side === 'buy' ? l.ask : l.bid,
        opp = side === 'buy' ? l.bid : l.ask;
      const ok = opp <= o.maxOpp && own > 0 && own >= o.minVol;
      if (!ok || (run.length && r !== run[run.length - 1] + step)) flush();
      if (ok) run.push(r);
    }
    flush();
  }
  return out;
}

export interface VolSwing {
  from: number;
  to: number;
  dir: 1 | -1;
  /** price (ticks) at both ends */
  p0: number;
  p1: number;
  vol: number;
  delta: number;
  dTrades: number;
  volPerTick: number;
  /** "NOE" = no effort: this swing extends beyond the last same-direction swing on clearly less volume; "NOR" = no result: clearly more volume, no extension */
  mark: '' | 'NOE' | 'NOR';
}
/**
 * DeepCharts Volume Swing: volume, delta, volume per tick and length of each zig-zag swing. Its thresholds for the NOE /
 * NOR marks are not published; here volume below 0.7× (above 1.3×) that of the previous swing in the same direction.
 */
export function volumeSwings(bars: FPBar[], rev: number): VolSwing[] {
  if (bars.length < 2 || !(rev > 0)) return [];
  const pv: { i: number; p: number }[] = [];
  let dir = 0,
    hi = 0,
    lo = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (dir >= 0 && b.h > bars[hi].h) hi = i;
    if (dir <= 0 && b.l < bars[lo].l) lo = i;
    if (dir === 0) {
      if (bars[hi].h - bars[lo].l >= rev) {
        dir = hi > lo ? 1 : -1;
        pv.push(dir > 0 ? { i: lo, p: bars[lo].l } : { i: hi, p: bars[hi].h });
      }
    } else if (dir > 0 && i > hi && bars[hi].h - b.l >= rev) {
      pv.push({ i: hi, p: bars[hi].h });
      dir = -1;
      lo = i;
      // the low of the bars since the top
      for (let k = hi + 1; k <= i; k++) if (bars[k].l < bars[lo].l) lo = k;
    } else if (dir < 0 && i > lo && b.h - bars[lo].l >= rev) {
      pv.push({ i: lo, p: bars[lo].l });
      dir = 1;
      hi = i;
      for (let k = lo + 1; k <= i; k++) if (bars[k].h > bars[hi].h) hi = k;
    }
  }
  if (dir) pv.push(dir > 0 ? { i: hi, p: bars[hi].h } : { i: lo, p: bars[lo].l });
  const out: VolSwing[] = [];
  for (let k = 1; k < pv.length; k++) {
    const a = pv[k - 1],
      z = pv[k];
    if (z.i <= a.i) continue;
    let vol = 0,
      delta = 0,
      dt = 0;
    // a swing owns the bars after its starting pivot, up to and including its end
    for (let i = a.i + 1; i <= z.i; i++) {
      vol += bars[i].vol;
      delta += bars[i].delta;
      dt += deltaTrades(bars[i]);
    }
    const s: VolSwing = { from: a.i, to: z.i, dir: z.p > a.p ? 1 : -1, p0: a.p, p1: z.p, vol, delta, dTrades: dt, volPerTick: vol / Math.max(1, Math.abs(z.p - a.p)), mark: '' };
    const prev = out[out.length - 2];
    if (prev && prev.dir === s.dir) {
      const beyond = s.dir > 0 ? s.p1 > prev.p1 : s.p1 < prev.p1;
      if (beyond && s.vol < 0.7 * prev.vol) s.mark = 'NOE';
      else if (!beyond && s.vol > 1.3 * prev.vol) s.mark = 'NOR';
    }
    out.push(s);
  }
  return out;
}

/** DeepCharts Deep Delta marker: both the highest and the lowest delta of the bar reached the threshold — a two-sided fight */
export const twoSided = (b: FPBar, thr: number) => thr > 0 && b.maxDelta >= thr && b.minDelta <= -thr;
