/**
 * Important levels and their confluence (after DeepCharts' Important Levels, Session Imbalance and
 * Confluence Identifier, whose help pages describe the inputs but not the arithmetic).
 *
 * Levels of completed periods come from candles: high, low, open and close are exact; the volume
 * profile (POC, value area, peaks) spreads each candle's volume evenly over its range, and the VWAP
 * uses the candle's typical price. Both are therefore approximations, finer the smaller the candles.
 */
import type { Candle } from '../core/types';
import { finalizeProfile, peaksValleys, type ProfileRow, type VolumeProfile } from './profile';
import type { Pivot } from './patterns';

export type Period = 'day' | 'week' | 'month';
export type LevelKind = 'hl' | 'oc' | 'avg' | 'va' | 'vwap' | 'peaks' | 'delta';

export interface Level {
  price: number;
  label: string;
  group: Period | 'ib' | 'swing';
  kind: LevelKind | 'open' | 'ib' | 'swing' | 'fib';
}

/** start (UTC) of the day, the week (Monday) or the month holding t */
export function periodStart(t: number, p: Period): number {
  const d = new Date(t);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (p === 'day') return day;
  if (p === 'week') return day - ((d.getUTCDay() + 6) % 7) * 86_400_000;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/** volume and buy volume by price from candles, spread evenly over each candle's range; row r covers [r, r+1) × step */
export function candleProfile(cs: Candle[], step: number, vaPct = 0.7): VolumeProfile {
  const rows = new Map<number, ProfileRow>();
  for (const c of cs) {
    const a = Math.floor(c.l / step),
      b = Math.floor(c.h / step);
    const n = b - a + 1,
      buy = c.vb ?? c.v / 2;
    for (let r = a; r <= b; r++) {
      let q = rows.get(r);
      if (!q) rows.set(r, (q = { row: r, vol: 0, buy: 0, sell: 0 }));
      q.vol += c.v / n;
      q.buy += buy / n;
      q.sell += (c.v - buy) / n;
    }
  }
  return finalizeProfile(rows, 1, vaPct);
}

const SHORT: Record<Period, string> = { day: 'D', week: 'W', month: 'M' };

/**
 * Levels of the last completed period, plus the open of the running one. Empty when the candles do
 * not reach back to the start of that period (a part of it would give wrong highs and volumes).
 */
export function priorLevels(cs: Candle[], period: Period, now: number, kinds: LevelKind[] = ['hl', 'oc', 'va']): Level[] {
  const start = periodStart(now, period),
    prev = periodStart(start - 1, period);
  const out: Level[] = [];
  const k = SHORT[period];
  const add = (price: number, label: string, kind: Level['kind']) => out.push({ price, label, group: period, kind });
  const cur = cs.find((c) => c.t >= start);
  if (cur && cs[0].t <= start) add(cur.o, `${k} open`, 'open');
  const q = cs.filter((c) => c.t >= prev && c.t < start);
  if (!q.length || q[0].t > prev || cs[0].t > prev) return out;
  let hi = -Infinity,
    lo = Infinity,
    v = 0,
    pv = 0;
  for (const c of q) {
    if (c.h > hi) hi = c.h;
    if (c.l < lo) lo = c.l;
    v += c.v;
    pv += ((c.h + c.l + c.c) / 3) * c.v;
  }
  if (kinds.includes('hl')) {
    add(hi, `P${k} high`, 'hl');
    add(lo, `P${k} low`, 'hl');
  }
  if (kinds.includes('oc')) {
    add(q[0].o, `P${k} open`, 'oc');
    add(q[q.length - 1].c, `P${k} close`, 'oc');
  }
  if (kinds.includes('avg')) add((hi + lo) / 2, `P${k} mid`, 'avg');
  if (kinds.includes('vwap') && v > 0) add(pv / v, `P${k} VWAP`, 'vwap');
  if (hi > lo && (kinds.includes('va') || kinds.includes('peaks') || kinds.includes('delta'))) {
    const step = (hi - lo) / 100;
    const vp = candleProfile(q, step);
    const mid = (r: number) => (r + 0.5) * step;
    if (kinds.includes('va')) {
      add(mid(vp.poc), `P${k} POC`, 'va');
      add(Math.min(hi, (vp.vah + 1) * step), `P${k} VAH`, 'va');
      add(Math.max(lo, vp.val * step), `P${k} VAL`, 'va');
    }
    if (kinds.includes('peaks')) {
      const pk = peaksValleys(vp, 8);
      const top = (a: number[], d: number) => [...a].sort((x, y) => d * ((vp.rows.get(y)?.vol ?? 0) - (vp.rows.get(x)?.vol ?? 0))).slice(0, 4);
      for (const r of top(pk.peaks, 1)) if (r !== vp.poc) add(mid(r), `P${k} peak`, 'peaks');
      for (const r of top(pk.valleys, -1)) add(mid(r), `P${k} valley`, 'peaks');
    }
    if (kinds.includes('delta')) {
      // rows with the largest one-sided volume
      const d = [...vp.rows.values()].sort((a, b) => Math.abs(b.buy - b.sell) - Math.abs(a.buy - a.sell))[0];
      if (d) add(mid(d.row), `P${k} ${d.buy > d.sell ? 'buy' : 'sell'} imbalance`, 'delta');
    }
  }
  return out;
}

/**
 * Initial balance of the UTC day holding `now`: the range of its first `minutes`, the middle, and
 * extensions as a share of the range. Only once those minutes are over.
 */
export function initialBalance(cs: Candle[], now: number, minutes = 60, ext: number[] = [50, 100]): Level[] {
  const a = periodStart(now, 'day'),
    b = a + minutes * 60_000;
  const q = cs.filter((c) => c.t >= a && c.t < b);
  if (now < b || !q.length || q[0].t > a) return [];
  const hi = Math.max(...q.map((c) => c.h)),
    lo = Math.min(...q.map((c) => c.l));
  const L = (price: number, label: string): Level => ({ price, label, group: 'ib', kind: 'ib' });
  return [L(hi, 'IB high'), L(lo, 'IB low'), L((hi + lo) / 2, 'IB mid'), ...ext.flatMap((e) => [L(hi + ((hi - lo) * e) / 100, `IB +${e}%`), L(lo - ((hi - lo) * e) / 100, `IB −${e}%`)])];
}

/** recent swing highs and lows, and the retracements of the last finished leg */
export function swingLevels(pv: Pivot[], n = 4, fibs: number[] = [38.2, 50, 61.8, 75]): Level[] {
  const done = pv.filter((p) => isFinite(p.ci));
  const out: Level[] = done.slice(-n).map((p) => ({ price: p.p, label: p.dir > 0 ? 'swing high' : 'swing low', group: 'swing', kind: 'swing' }));
  if (done.length >= 2) {
    const [a, b] = done.slice(-2);
    for (const f of fibs) out.push({ price: b.p + ((a.p - b.p) * f) / 100, label: `${f}%`, group: 'swing', kind: 'fib' });
  }
  return out;
}

export interface Zone {
  lo: number;
  hi: number;
  levels: Level[];
}

/**
 * Confluence: places where at least `min` levels lie within `range` (price units) of each other.
 * The group with the most levels is taken first (the tightest on a tie); a level counts once.
 */
export function confluence(levels: Level[], range: number, min = 3): Zone[] {
  let left = [...levels].filter((l) => isFinite(l.price)).sort((a, b) => a.price - b.price);
  const out: Zone[] = [];
  for (;;) {
    let bi = -1,
      bj = -1;
    for (let i = 0, j = 0; i < left.length; i++) {
      if (j < i) j = i;
      while (j + 1 < left.length && left[j + 1].price - left[i].price <= range) j++;
      const n = j - i,
        bn = bj - bi;
      if (bi < 0 || n > bn || (n === bn && left[j].price - left[i].price < left[bj].price - left[bi].price)) ((bi = i), (bj = j));
    }
    if (bi < 0 || bj - bi + 1 < Math.max(2, min)) break;
    out.push({ lo: left[bi].price, hi: left[bj].price, levels: left.slice(bi, bj + 1) });
    left = [...left.slice(0, bi), ...left.slice(bj + 1)];
  }
  return out.sort((a, b) => b.levels.length - a.levels.length);
}

export interface PriceGap {
  /** bar after the gap */
  i: number;
  lo: number;
  hi: number;
  dir: 1 | -1;
  /** bar that closed the gap, or −1 */
  end: number;
}

/**
 * Gaps between bars (DeepCharts Gap Detector): open against the previous close, or with `whole` the
 * whole bar beyond the previous bar's range. `min` is a fraction of price. A gap ends at the first
 * bar that trades back through all of it.
 */
export function priceGaps(b: { o: ArrayLike<number>; h: ArrayLike<number>; l: ArrayLike<number>; c: ArrayLike<number> }, min: number, whole = false): PriceGap[] {
  const out: PriceGap[] = [];
  const open: PriceGap[] = [];
  for (let i = 1; i < b.o.length; i++) {
    for (let k = open.length - 1; k >= 0; k--) {
      const g = open[k];
      if (g.dir > 0 ? b.l[i] <= g.lo : b.h[i] >= g.hi) ((g.end = i), open.splice(k, 1));
    }
    const up = whole ? b.l[i] - b.h[i - 1] : b.o[i] - b.c[i - 1],
      dn = whole ? b.l[i - 1] - b.h[i] : b.c[i - 1] - b.o[i];
    const ref = b.c[i - 1];
    if (up > 0 && up >= min * ref) open.push((out[out.length] = { i, lo: whole ? b.h[i - 1] : ref, hi: whole ? b.l[i] : b.o[i], dir: 1, end: -1 }));
    else if (dn > 0 && dn >= min * ref) open.push((out[out.length] = { i, lo: whole ? b.h[i] : b.o[i], hi: whole ? b.l[i - 1] : ref, dir: -1, end: -1 }));
    const g = out[out.length - 1];
    if (g && g.i === i && (g.dir > 0 ? b.l[i] <= g.lo : b.h[i] >= g.hi)) ((g.end = i), open.pop()); // filled by its own bar
  }
  return out;
}
