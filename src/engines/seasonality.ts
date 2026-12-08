/** Seasonality and simple market-breadth calculations (Bloomberg SEAG, MOV, FXC; MotiveWave Seasonality). Pure. */
import type { Candle } from '../core/types';

const DAY = 86_400_000;
export interface Stat {
  n: number;
  mean: number;
  median: number;
  /** share of observations above zero */
  hit: number;
  /** t-statistic of the mean (NaN below 3 observations) */
  t: number;
}
export function stat(x: number[]): Stat {
  const v = x.filter((y) => Number.isFinite(y)).sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { n: 0, mean: NaN, median: NaN, hit: NaN, t: NaN };
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = n > 2 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : NaN;
  return { n, mean, median: n % 2 ? v[n >> 1] : (v[n / 2 - 1] + v[n / 2]) / 2, hit: v.filter((y) => y > 0).length / n, t: sd > 0 ? mean / (sd / Math.sqrt(n)) : NaN };
}

/**
 * Month-by-month returns from daily candles (UTC). A month counts only if the previous month's last close is
 * known; the running month is included in the table but not in the averages.
 */
export function monthlyReturns(daily: Candle[], now = Date.now()) {
  const close = new Map<string, number>(); // "2026-1" → last close of that month
  const key = (y: number, m: number) => `${y}-${m}`;
  let first = '';
  for (const c of daily) {
    const d = new Date(c.t);
    const k = key(d.getUTCFullYear(), d.getUTCMonth());
    first ||= k;
    close.set(k, c.c);
  }
  const nd = new Date(now);
  const cur = key(nd.getUTCFullYear(), nd.getUTCMonth());
  const years = [...new Set(daily.map((c) => new Date(c.t).getUTCFullYear()))];
  const rows = years.map((y) => ({
    year: y,
    m: Array.from({ length: 12 }, (_, m) => {
      const a = close.get(m ? key(y, m - 1) : key(y - 1, 11)),
        b = close.get(key(y, m));
      return a && b ? b / a - 1 : NaN;
    }),
  }));
  const stats = Array.from({ length: 12 }, (_, m) => stat(rows.filter((r) => key(r.year, m) !== cur).map((r) => r.m[m])));
  return { rows, stats, running: cur };
}

/** returns grouped by hour of day (0–23) or day of week (0 = Monday), UTC; the last, unfinished candle is left out */
export function byClock(c: Candle[], kind: 'hour' | 'weekday'): Stat[] {
  const g: number[][] = Array.from({ length: kind === 'hour' ? 24 : 7 }, () => []);
  for (let i = 0; i < c.length - 1; i++) {
    const d = new Date(c[i].t);
    g[kind === 'hour' ? d.getUTCHours() : (d.getUTCDay() + 6) % 7].push(c[i].c / c[i].o - 1);
  }
  return g.map(stat);
}

/**
 * Average path through the year: for each day of the year, the mean percentage change since 1 January over all
 * complete years, plus this year's actual path. 29 February is folded into the 28th.
 */
export function yearPath(daily: Candle[], now = Date.now()) {
  const thisYear = new Date(now).getUTCFullYear();
  const by = new Map<number, number[]>();
  const open = new Map<number, number>();
  const doy = (t: number) => {
    const d = new Date(t);
    const y = d.getUTCFullYear();
    const k = Math.floor((t - Date.UTC(y, 0, 1)) / DAY);
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    return leap && k >= 59 ? k - 1 : k;
  };
  for (const c of daily) {
    const y = new Date(c.t).getUTCFullYear();
    if (!by.has(y)) {
      if (doy(c.t) !== 0) open.set(y, NaN); // starts in the middle of the year: no reference point
      else open.set(y, c.o);
      by.set(y, new Array(365).fill(NaN));
    }
    by.get(y)![doy(c.t)] = c.c / open.get(y)! - 1;
  }
  const full = [...by].filter(([y, v]) => y < thisYear && Number.isFinite(open.get(y)!) && Number.isFinite(v[364]));
  const avg = Array.from({ length: 365 }, (_, i) => stat(full.map(([, v]) => v[i])).mean);
  const cur = by.get(thisYear) ?? new Array(365).fill(NaN);
  const today = doy(Math.floor(now / DAY) * DAY);
  // projection: this year's level carried along the average path's remaining changes
  const base = cur[today];
  const proj = avg.map((a, i) => (i >= today && Number.isFinite(base) ? (1 + base) * ((1 + a) / (1 + avg[today])) - 1 : NaN));
  return { avg, cur, proj, years: full.map(([y]) => y) };
}

/** contribution of each asset to the volume-weighted average 24 h move (weights sum to 1) */
export function contributions<T extends { sym: string; chg: number; volUsd: number }>(rows: T[]) {
  const tot = rows.reduce((a, r) => a + r.volUsd, 0);
  const out = rows.map((r) => ({ ...r, weight: tot > 0 ? r.volUsd / tot : NaN, contrib: tot > 0 ? (r.volUsd / tot) * r.chg : NaN }));
  return { total: out.reduce((a, r) => a + r.contrib, 0), rows: out.sort((a, b) => Math.abs(b.contrib) - Math.abs(a.contrib)), adv: rows.filter((r) => r.chg > 0).length, dec: rows.filter((r) => r.chg < 0).length };
}

/** cross rates: value of one unit of the row asset in the column asset, from USD(T) prices */
export const crossRates = (px: Map<string, number>, list: string[]) => list.map((r) => list.map((c) => (px.get(r)! > 0 && px.get(c)! > 0 ? px.get(r)! / px.get(c)! : NaN)));

/** annualised simple basis of a dated future */
export const annualBasis = (future: number, index: number, msToExpiry: number) => (index > 0 && msToExpiry > 0 ? (future / index - 1) * ((365 * DAY) / msToExpiry) : NaN);
