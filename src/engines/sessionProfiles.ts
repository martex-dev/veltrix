/**
 * Volume profiles of sessions (UTC day, US cash hours, overnight, week, several days together), their
 * naked points of control, and market profiles (TPO), all from candles.
 *
 * Highs, lows and TPOs are exact as long as a candle is not longer than a TPO period. Volume by price is
 * an estimate: each candle's volume is spread evenly over its range.
 */
import type { Candle } from '../core/types';
import { valueArea } from './footprint';
import { periodStart } from './levels';
import { finalizeProfile, type ProfileRow, type TPOProfile, type VolumeProfile } from './profile';

const DAY = 86_400_000;

export type Scope = 'day' | 'rth' | 'eth' | 'week';
export const SCOPE_LABEL: Record<Scope, string> = { day: 'UTC day', rth: 'US cash hours', eth: 'Overnight', week: 'Week' };

export interface SessionHours {
  /** minutes after local midnight */
  start: number;
  end: number;
  zone: string;
}
/** New York stock-exchange hours: crypto trades around the clock, but its volume follows them */
export const US_CASH: SessionHours = { start: 9 * 60 + 30, end: 16 * 60, zone: 'America/New_York' };

const fmts = new Map<string, Intl.DateTimeFormat>();
/** milliseconds to add to UTC to get the zone's wall clock at `t` */
export function zoneOffset(t: number, zone: string): number {
  if (zone === 'UTC') return 0;
  let f = fmts.get(zone);
  if (!f) fmts.set(zone, (f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })));
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}

export interface Span {
  from: number;
  to: number;
}

function cashSpans(from: number, to: number, h: SessionHours): Span[] {
  const out: Span[] = [];
  for (let d = Math.floor(from / DAY) * DAY - DAY; d <= to + DAY; d += DAY) {
    const wd = new Date(d).getUTCDay(); // d stands for a local calendar day here
    if (wd === 0 || wd === 6) continue;
    const off = zoneOffset(d + DAY / 2, h.zone);
    out.push({ from: d + h.start * 60_000 - off, to: d + h.end * 60_000 - off });
  }
  return out;
}

/** the sessions that overlap [from, to], oldest first; exchange holidays are not known here and count as ordinary days */
export function sessionSpans(from: number, to: number, scope: Scope, h: SessionHours = US_CASH): Span[] {
  let out: Span[] = [];
  if (scope === 'day' || scope === 'week') {
    const len = scope === 'day' ? DAY : 7 * DAY;
    for (let t = periodStart(from, scope); t <= to; t += len) out.push({ from: t, to: t + len });
  } else {
    // a weekend and a day to spare on either side, so that every overnight session has both ends
    const c = cashSpans(from - 5 * DAY, to + 5 * DAY, h);
    out = scope === 'rth' ? c : c.slice(1).map((x, i) => ({ from: c[i].to, to: x.from }));
  }
  return out.filter((x) => x.to > from && x.from <= to);
}

/** the part of `cs` (in time order) with from ≤ t < to */
export function slice(cs: Candle[], from: number, to: number): Candle[] {
  const lb = (t: number) => {
    let a = 0,
      b = cs.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (cs[m].t < t) a = m + 1;
      else b = m;
    }
    return a;
  };
  return cs.slice(lb(from), lb(to));
}

/** volume profile from candles in tick rows, the same units as profileFromTrades */
export function profileFromCandles(cs: Candle[], tick: number, step: number, vaPct = 0.7): VolumeProfile {
  const rows = new Map<number, ProfileRow>();
  const k = tick * step;
  for (const c of cs) {
    const a = Math.floor(c.l / k + 1e-9),
      b = Math.floor(c.h / k + 1e-9),
      n = b - a + 1,
      buy = c.vb ?? c.v / 2;
    for (let i = a; i <= b; i++) {
      const r = i * step;
      let q = rows.get(r);
      if (!q) rows.set(r, (q = { row: r, vol: 0, buy: 0, sell: 0 }));
      q.vol += c.v / n;
      q.buy += buy / n;
      q.sell += (c.v - buy) / n;
    }
  }
  return finalizeProfile(rows, step, vaPct);
}

/** market profile from candles: every price between a period's low and high gets that period's letter */
export function tpoFromCandles(cs: Candle[], t0: number, tick: number, step: number, periodMs = 30 * 60_000, ibPeriods = 2, vaPct = 0.7): TPOProfile {
  const k = tick * step;
  const row = (p: number) => Math.floor(p / k + 1e-9) * step;
  const per = new Map<number, { h: number; l: number }>();
  for (const c of cs) {
    if (c.t < t0) continue;
    const p = Math.floor((c.t - t0) / periodMs),
      q = per.get(p);
    if (!q) per.set(p, { h: c.h, l: c.l });
    else ((q.h = Math.max(q.h, c.h)), (q.l = Math.min(q.l, c.l)));
  }
  const rows = new Map<number, number[]>();
  let ibHigh = -Infinity,
    ibLow = Infinity,
    periods = 0;
  for (const [p, q] of [...per].sort((a, b) => a[0] - b[0])) {
    periods = Math.max(periods, p + 1);
    const lo = row(q.l),
      hi = row(q.h);
    for (let r = lo; r <= hi; r += step) {
      const a = rows.get(r);
      if (a) a.push(p);
      else rows.set(r, [p]);
    }
    if (p < ibPeriods) ((ibHigh = Math.max(ibHigh, hi)), (ibLow = Math.min(ibLow, lo)));
  }
  const va = valueArea(new Map([...rows].map(([r, a]) => [r, a.length])), vaPct, step);
  const singlePrints = [...rows].filter(([, a]) => a.length === 1).map(([r]) => r).sort((a, b) => a - b);
  const first = cs.find((c) => c.t >= t0);
  return { rows, periods, periodMs, t0, ...va, ibHigh, ibLow, singlePrints, open: first ? row(first.o) : NaN, close: cs.length ? row(cs[cs.length - 1].c) : NaN, step };
}

/**
 * Strongest high- and low-volume nodes, at most `n` each: peaks that stand out from the valley towards
 * the next higher peak, and valleys that lie below the peaks on both sides, by a tenth of the largest
 * row or more. The point of control is not listed again.
 */
export function keyNodes(vp: VolumeProfile, n = 3): { hvn: number[]; lvn: number[] } {
  const keys = [...vp.rows.keys()].sort((a, b) => a - b);
  if (keys.length < 7) return { hvn: [], lvn: [] };
  const lo = keys[0],
    m = Math.round((keys[keys.length - 1] - lo) / vp.step) + 1;
  // smoothed over three rows
  const raw = Array.from({ length: m }, (_, i) => vp.rows.get(lo + i * vp.step)?.vol ?? 0);
  const v = raw.map((x, i) => (x + (raw[i - 1] ?? x) + (raw[i + 1] ?? x)) / 3);
  // how far row i stands out upwards (sign 1) or downwards (−1): the smaller of its two sides
  const stands = (i: number, sign: 1 | -1) => {
    const side = (d: 1 | -1) => {
      let far = 0;
      for (let j = i + d; j >= 0 && j < m; j += d) {
        const q = sign * (v[i] - v[j]);
        if (q < 0 || (q === 0 && d < 0)) break; // a higher peak (deeper valley); of equal rows the first counts
        far = Math.max(far, q);
      }
      return far;
    };
    return Math.min(side(1), side(-1));
  };
  const pick = (sign: 1 | -1) =>
    v
      .map((_, i) => ({ r: lo + i * vp.step, s: i > 0 && i < m - 1 ? stands(i, sign) : 0 }))
      .filter((x) => x.s >= 0.1 * vp.maxVol && (sign < 0 || Math.abs(x.r - vp.poc) > 2 * vp.step))
      .sort((a, b) => b.s - a.s)
      .slice(0, n)
      .map((x) => x.r);
  return { hvn: pick(1), lvn: pick(-1) };
}

export interface SessionProfile extends Span {
  hi: number;
  lo: number;
  /** price of one row; row r covers [r, r+1) × step */
  step: number;
  vp: VolumeProfile;
  poc: number;
  vah: number;
  val: number;
  hvn: number[];
  lvn: number[];
  /** over, so its point of control is final */
  done: boolean;
  /** when price first came back to the point of control after the session; Infinity while it is naked */
  touched: number;
}

const nice = (x: number) => {
  const e = 10 ** Math.floor(Math.log10(x)),
    m = x / e;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e;
};

/** time of the first candle from `t` on whose range holds `price`, or Infinity */
export function firstTouch(cs: Candle[], t: number, price: number): number {
  for (const c of slice(cs, t, Infinity)) if (c.l <= price && price <= c.h) return c.t;
  return Infinity;
}

/**
 * One profile per span. Spans the candles do not reach back to are left out: a part of a session would
 * show a wrong point of control. `now` decides which sessions are over.
 */
export function sessionProfiles(cs: Candle[], spans: Span[], now: number, rows = 60, vaPct = 0.7): SessionProfile[] {
  const out: SessionProfile[] = [];
  if (!cs.length) return out;
  for (const s of spans) {
    if (cs[0].t > s.from) continue;
    const q = slice(cs, s.from, s.to);
    if (!q.length) continue;
    let hi = -Infinity,
      lo = Infinity;
    for (const c of q) ((hi = Math.max(hi, c.h)), (lo = Math.min(lo, c.l)));
    const step = nice(Math.max(hi - lo, hi * 1e-5) / rows);
    const vp = profileFromCandles(q, step, 1, vaPct);
    const mid = (r: number) => (r + 0.5) * step;
    const nodes = keyNodes(vp);
    const poc = mid(vp.poc),
      done = now >= s.to;
    out.push({ ...s, hi, lo, step, vp, poc, vah: Math.min(hi, (vp.vah + 1) * step), val: Math.max(lo, vp.val * step), hvn: nodes.hvn.map(mid), lvn: nodes.lvn.map(mid), done, touched: done ? firstTouch(cs, s.to, poc) : Infinity });
  }
  return out;
}

/** finished sessions whose point of control has not been traded again, newest first */
export const nakedPocs = (p: SessionProfile[]) => p.filter((x) => x.done && x.touched === Infinity).reverse();
