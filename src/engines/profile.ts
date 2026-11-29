/**
 * Volume profile (VbP / VAP), Market Profile (TPO) and VWAP family.
 */
import { valueArea, type FPBar } from './footprint';
import type { TradeStore } from './tradeStore';

export interface ProfileRow {
  row: number;
  vol: number;
  buy: number;
  sell: number;
}

export interface VolumeProfile {
  rows: Map<number, ProfileRow>;
  total: number;
  poc: number;
  vah: number;
  val: number;
  maxVol: number;
  /** high/low volume nodes (local maxima/minima after smoothing) */
  hvn: number[];
  lvn: number[];
  step: number;
}

export function profileFromTrades(store: TradeStore, t0: number, t1: number, tick: number, step: number, vaPct = 0.7): VolumeProfile {
  const rows = new Map<number, ProfileRow>();
  const k0 = store.lowerBound(t0);
  for (let k = k0; k < store.length; k++) {
    const i = store.idx(k);
    const ts = store.ts[i];
    if (ts > t1) break;
    const pi = Math.round(store.price[i] / tick);
    const r = Math.floor(pi / step) * step;
    let pr = rows.get(r);
    if (!pr) rows.set(r, (pr = { row: r, vol: 0, buy: 0, sell: 0 }));
    const s = store.size[i];
    pr.vol += s;
    if (store.side[i] > 0) pr.buy += s;
    else pr.sell += s;
  }
  return finalizeProfile(rows, step, vaPct);
}

export function profileFromBars(bars: FPBar[], step: number, vaPct = 0.7): VolumeProfile {
  const rows = new Map<number, ProfileRow>();
  for (const b of bars)
    for (const [r0, l] of b.levels) {
      const r = Math.floor(r0 / step) * step;
      let pr = rows.get(r);
      if (!pr) rows.set(r, (pr = { row: r, vol: 0, buy: 0, sell: 0 }));
      pr.vol += l.bid + l.ask;
      pr.buy += l.ask;
      pr.sell += l.bid;
    }
  return finalizeProfile(rows, step, vaPct);
}

export function finalizeProfile(rows: Map<number, ProfileRow>, step: number, vaPct: number): VolumeProfile {
  const vols = new Map<number, number>();
  let total = 0,
    maxVol = 0;
  for (const [r, p] of rows) {
    vols.set(r, p.vol);
    total += p.vol;
    if (p.vol > maxVol) maxVol = p.vol;
  }
  const va = valueArea(vols, vaPct, step);
  const { hvn, lvn } = nodes(rows, step);
  return { rows, total, maxVol, step, ...va, hvn, lvn };
}

/** HVN/LVN: local extrema of a 5-row smoothed profile, filtered by prominence */
function nodes(rows: Map<number, ProfileRow>, step: number) {
  const keys = [...rows.keys()].sort((a, b) => a - b);
  if (keys.length < 7) return { hvn: [], lvn: [] };
  const lo = keys[0],
    hi = keys[keys.length - 1];
  const n = Math.round((hi - lo) / step) + 1;
  const v = new Float64Array(n);
  for (const [r, p] of rows) v[Math.round((r - lo) / step)] = p.vol;
  const sm = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0,
      c = 0;
    for (let j = -2; j <= 2; j++) if (i + j >= 0 && i + j < n) (s += v[i + j]), c++;
    sm[i] = s / c;
  }
  let mx = 0;
  for (const x of sm) if (x > mx) mx = x;
  const hvn: number[] = [],
    lvn: number[] = [];
  for (let i = 2; i < n - 2; i++) {
    if (sm[i] > sm[i - 1] && sm[i] >= sm[i + 1] && sm[i] > sm[i - 2] && sm[i] >= sm[i + 2] && sm[i] > 0.35 * mx) hvn.push(lo + i * step);
    if (sm[i] < sm[i - 1] && sm[i] <= sm[i + 1] && sm[i] < sm[i - 2] && sm[i] <= sm[i + 2] && sm[i] < 0.6 * mx) lvn.push(lo + i * step);
  }
  return { hvn, lvn };
}

// ─────────────────────────── TPO / Market Profile ───────────────────────────

export interface TPOProfile {
  /** row -> list of period indices (letters) that traded there */
  rows: Map<number, number[]>;
  periods: number;
  periodMs: number;
  t0: number;
  poc: number; // by TPO count
  vah: number;
  val: number;
  ibHigh: number; // initial balance = first `ibPeriods` periods
  ibLow: number;
  singlePrints: number[];
  open: number;
  close: number;
  step: number;
}

export const TPO_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXabcdefghijklmnopqrstuvwx';

export function tpoFromTrades(store: TradeStore, t0: number, t1: number, tick: number, step: number, periodMs = 30 * 60_000, ibPeriods = 2, vaPct = 0.7): TPOProfile {
  const rows = new Map<number, number[]>();
  const k0 = store.lowerBound(t0);
  let open = NaN,
    close = NaN,
    ibH = -Infinity,
    ibL = Infinity,
    periods = 0;
  for (let k = k0; k < store.length; k++) {
    const i = store.idx(k);
    const ts = store.ts[i];
    if (ts > t1) break;
    const pi = Math.round(store.price[i] / tick);
    const r = Math.floor(pi / step) * step;
    const p = Math.floor((ts - t0) / periodMs);
    periods = Math.max(periods, p + 1);
    if (isNaN(open)) open = r;
    close = r;
    let arr = rows.get(r);
    if (!arr) rows.set(r, (arr = []));
    if (arr[arr.length - 1] !== p) arr.push(p);
    if (p < ibPeriods) {
      if (r > ibH) ibH = r;
      if (r < ibL) ibL = r;
    }
  }
  const counts = new Map<number, number>();
  for (const [r, a] of rows) counts.set(r, a.length);
  const va = valueArea(counts, vaPct, step);
  const singlePrints = [...rows.entries()].filter(([, a]) => a.length === 1).map(([r]) => r).sort((a, b) => a - b);
  return { rows, periods, periodMs, t0, ...va, ibHigh: ibH, ibLow: ibL, singlePrints, open, close, step };
}

// ───────────────────────────────── VWAP ─────────────────────────────────

export interface VwapPoint {
  t: number;
  vwap: number;
  sd: number;
}

/**
 * Session or anchored VWAP with volume-weighted standard deviation bands:
 *   vwap = Σpv / Σv ;  var = Σ(p²v)/Σv − vwap²
 * Computed incrementally over trades (exact, not bar-approximated).
 */
export class VwapCalc {
  pv = 0;
  v = 0;
  p2v = 0;
  add(price: number, size: number) {
    this.pv += price * size;
    this.v += size;
    this.p2v += price * price * size;
  }
  get vwap() {
    return this.v > 0 ? this.pv / this.v : NaN;
  }
  get sd() {
    if (this.v <= 0) return NaN;
    const m = this.pv / this.v;
    return Math.sqrt(Math.max(0, this.p2v / this.v - m * m));
  }
  reset() {
    this.pv = this.v = this.p2v = 0;
  }
}

/** VWAP series over candles (typical price weighting) with anchor & reset period */
export function vwapSeries(t: number[], h: number[], l: number[], c: number[], v: number[], opts: { anchor?: number; resetMs?: number } = {}): { vwap: number[]; sd: number[] } {
  const out: number[] = [],
    sdo: number[] = [];
  const calc = new VwapCalc();
  let period = -1;
  for (let i = 0; i < c.length; i++) {
    if (opts.anchor !== undefined && t[i] < opts.anchor) {
      out.push(NaN);
      sdo.push(NaN);
      continue;
    }
    if (opts.resetMs) {
      const p = Math.floor(t[i] / opts.resetMs);
      if (p !== period) {
        period = p;
        calc.reset();
      }
    }
    calc.add((h[i] + l[i] + c[i]) / 3, v[i]);
    out.push(calc.vwap);
    sdo.push(calc.sd);
  }
  return { vwap: out, sd: sdo };
}

/**
 * Split / merged profile segments. Periods of `len` ms aligned to the epoch, covering
 * [first, now], at most `maxPeriods` (most recent). Each merge [a, b] (period start times,
 * inclusive) collapses those periods into one composite segment.
 */
export function splitSegments(first: number, now: number, len: number, merges: [number, number][], maxPeriods = 24): { from: number; to: number; periods: number[] }[] {
  if (!(len > 0) || !isFinite(first) || now < first) return [];
  let p0 = Math.floor(first / len) * len;
  const pN = Math.floor(now / len) * len;
  if ((pN - p0) / len + 1 > maxPeriods) p0 = pN - (maxPeriods - 1) * len;
  const out: { from: number; to: number; periods: number[] }[] = [];
  for (let p = p0; p <= pN; p += len) {
    const m = merges.find(([a, b]) => p >= a && p <= b);
    const last = out[out.length - 1];
    if (m && last && last.periods.length && last.periods[0] >= m[0] && last.periods[0] <= m[1]) {
      last.periods.push(p);
      last.to = p + len;
    } else out.push({ from: p, to: p + len, periods: [p] });
  }
  return out;
}

// ───────────────────── Sierra TPO / VbP extras (session 7) ─────────────────────

/**
 * Poor high / poor low (Sierra TPO "Extend Poor High/Poor Low"): the extreme row of the profile
 * has two or more TPOs — the auction ended without a single-print tail (no excess), so the
 * level is often revisited. `tol` = how many rows below the high (above the low) may also be
 * compared (Sierra "price increments for comparison"; 0 = the extreme row only).
 */
export function poorExtremes(t: TPOProfile, tol = 0): { poorHigh: number | null; poorLow: number | null } {
  if (!t.rows.size) return { poorHigh: null, poorLow: null };
  const keys = [...t.rows.keys()];
  const hi = Math.max(...keys),
    lo = Math.min(...keys);
  const poor = (r: number, dir: -1 | 1) => {
    for (let k = 0; k <= tol; k++) if ((t.rows.get(r + dir * k * t.step)?.length ?? 0) < 2) return false;
    return true;
  };
  return { poorHigh: poor(hi, -1) ? hi : null, poorLow: poor(lo, 1) ? lo : null };
}

/** Initial-balance extension levels (Sierra "IBR 1-4 Extension Percentage"), in rows (price index units) */
export function ibExtensions(t: TPOProfile, pcts: number[] = [50, 100, 150, 200]): { pct: number; up: number; dn: number }[] {
  if (!isFinite(t.ibHigh) || !isFinite(t.ibLow)) return [];
  const range = t.ibHigh + t.step - t.ibLow; // rows are bucket bottoms: IB spans to the top of its high row
  return pcts.filter((p) => p > 0).map((p) => ({ pct: p, up: t.ibHigh + t.step + (range * p) / 100, dn: t.ibLow - (range * p) / 100 }));
}

/** volume-weighted mean price and standard deviation of a profile (Sierra VbP "mean price and standard deviation bands"), in price-index units at row centres */
export function profileMeanSd(vp: VolumeProfile): { mean: number; sd: number } {
  let w = 0,
    m = 0;
  for (const [r, row] of vp.rows) {
    w += row.vol;
    m += (r + vp.step / 2) * row.vol;
  }
  if (!(w > 0)) return { mean: NaN, sd: NaN };
  m /= w;
  let v = 0;
  for (const [r, row] of vp.rows) v += row.vol * (r + vp.step / 2 - m) ** 2;
  return { mean: m, sd: Math.sqrt(v / w) };
}

// ───────────────────── Sierra VbP periods & peaks/valleys (session 8) ─────────────────────

/**
 * Sierra VbP "Peaks and Valleys" with a sensitivity: a row is a peak when its volume is ≥ every
 * row within ±`sens` rows (and > at least one of them), a valley when ≤ every row within ±`sens`
 * (and < at least one). Rows missing from the profile count as zero volume. The profile's own
 * high and low rows are included only when `includeHighLow`.
 */
export function peaksValleys(vp: VolumeProfile, sens = 3, includeHighLow = false): { peaks: number[]; valleys: number[] } {
  const keys = [...vp.rows.keys()].sort((a, b) => a - b);
  if (!keys.length) return { peaks: [], valleys: [] };
  const lo = keys[0],
    hi = keys[keys.length - 1],
    st = vp.step;
  const v = (r: number) => vp.rows.get(r)?.vol ?? 0;
  const peaks: number[] = [],
    valleys: number[] = [];
  for (let r = lo; r <= hi; r += st) {
    if (!includeHighLow && (r === lo || r === hi)) continue;
    const x = v(r);
    let ge = true,
      le = true,
      gt = false,
      lt = false;
    for (let k = 1; k <= sens; k++)
      for (const n of [r - k * st, r + k * st]) {
        if (n < lo || n > hi) continue; // beyond the profile: not compared
        const y = v(n);
        if (x < y) ge = false;
        if (x > y) le = false;
        if (x > y) gt = true;
        if (x < y) lt = true;
      }
    if (ge && gt && x > 0) peaks.push(r);
    else if (le && lt) valleys.push(r);
  }
  return { peaks, valleys };
}

/**
 * Sierra VbP "Specified Volume" period type: consecutive segments that each contain `volPer` of
 * traded volume (the last one is still filling). Returns the most recent `max` segments.
 */
export function volumeSegments(store: TradeStore, from: number, volPer: number, max = 24): { from: number; to: number; periods: number[]; vol: number }[] {
  const out: { from: number; to: number; periods: number[]; vol: number }[] = [];
  if (!(volPer > 0)) return out;
  let cur: { from: number; to: number; periods: number[]; vol: number } | null = null;
  for (let k = store.lowerBound(from); k < store.length; k++) {
    const i = store.idx(k);
    const ts = store.ts[i];
    if (!cur) {
      cur = { from: ts, to: ts + 1, periods: [ts], vol: 0 };
      out.push(cur);
    }
    cur.vol += store.size[i];
    cur.to = ts + 1;
    if (cur.vol >= volPer) cur = null;
  }
  return out.slice(-max);
}

/**
 * Start of the current swing (Sierra VbP "Based on Zig Zag", DeepCharts Deep Swing Profile):
 * zig-zag on trade prices with a reversal of `revFrac` (e.g. 0.003 = 0.3 %); returns the time of
 * the last CONFIRMED swing extreme, i.e. where the current leg began. NaN if no swing confirmed.
 */
export function swingStart(store: TradeStore, from: number, revFrac: number): { t: number; price: number; dir: 1 | -1 } | null {
  let dir = 0;
  let hi = -Infinity,
    hiT = NaN,
    lo = Infinity,
    loT = NaN;
  let last: { t: number; price: number; dir: 1 | -1 } | null = null;
  for (let k = store.lowerBound(from); k < store.length; k++) {
    const i = store.idx(k);
    const p = store.price[i],
      t = store.ts[i];
    if (p > hi) (hi = p), (hiT = t);
    if (p < lo) (lo = p), (loT = t);
    if (dir >= 0 && p <= hi * (1 - revFrac) && (dir === 1 || hiT > loT)) {
      // reversal down from the high: the up-leg ended at the high → current leg (down) starts there
      last = { t: hiT, price: hi, dir: -1 };
      dir = -1;
      (lo = p), (loT = t);
    } else if (dir <= 0 && p >= lo * (1 + revFrac) && (dir === -1 || loT > hiT)) {
      last = { t: loT, price: lo, dir: 1 };
      dir = 1;
      (hi = p), (hiT = t);
    }
  }
  return last;
}

