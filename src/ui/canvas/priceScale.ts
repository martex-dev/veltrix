/**
 * Price axis of a chart: linear or logarithmic mapping, auto-range padding, zoom, pan, and grid ticks.
 * On a log scale padding, zooming and panning work on ratios, so the range can never reach zero
 * (a linear margin below a long history would: 3,000 … 126,000 minus 6 % is negative).
 */
import { ticks } from './draw';

export interface Range {
  lo: number;
  hi: number;
}

/** a usable range: hi above lo, and above zero on a log scale */
export function safeRange(r: Range, log: boolean): Range {
  let { lo, hi } = r;
  if (!(hi > lo)) {
    const d = Math.abs(hi) * 0.001 || 1;
    lo = hi - d;
    hi = hi + d;
  }
  if (log && !(lo > 0)) lo = hi > 0 ? hi / 1000 : 0.001;
  if (log && !(hi > lo)) hi = lo * 10;
  return { lo, hi };
}

/** add a margin on both sides: a share of the range (linear) or of the ratio (log) */
export function padRange(r: Range, log: boolean, frac = 0.06): Range {
  return zoomRange(r, 1 + 2 * frac, log);
}

/** stretch the range by `f` around its centre (f > 1 zooms out) */
export function zoomRange(r: Range, f: number, log: boolean): Range {
  const { lo, hi } = safeRange(r, log);
  if (log) {
    const mid = (Math.log(lo) + Math.log(hi)) / 2,
      half = ((Math.log(hi) - Math.log(lo)) / 2) * f;
    return { lo: Math.exp(mid - half), hi: Math.exp(mid + half) };
  }
  const mid = (lo + hi) / 2,
    half = ((hi - lo) / 2) * f;
  return { lo: mid - half, hi: mid + half };
}

/** move the range up by `share` of its height */
export function panRange(r: Range, share: number, log: boolean): Range {
  const { lo, hi } = safeRange(r, log);
  if (log) {
    const k = Math.pow(hi / lo, share);
    return { lo: lo * k, hi: hi * k };
  }
  const d = (hi - lo) * share;
  return { lo: lo + d, hi: hi + d };
}

/** price → pixel (0 = top) and back, over `h` pixels */
export function priceScale(range: Range, h: number, log: boolean) {
  const { lo, hi } = safeRange(range, log);
  const f = (v: number) => (log ? Math.log(v) : v);
  const a = f(lo),
    b = f(hi);
  return {
    Y: (v: number) => h - ((f(v) - a) / (b - a)) * h,
    P: (y: number) => {
      const v = a + ((h - y) / h) * (b - a);
      return log ? Math.exp(v) : v;
    },
  };
}

/** grid prices: evenly spaced, or 1-2-5 per decade when a log range spans more than a factor of 4 */
export function priceTicks(range: Range, target: number, log: boolean): { ticks: number[]; step: number } {
  const { lo, hi } = safeRange(range, log);
  if (!log || hi / lo < 4) return ticks(lo, hi, target);
  const all: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++)
    for (const m of [1, 2, 5]) {
      const v = +(m * Math.pow(10, e)).toPrecision(6);
      if (v >= lo && v <= hi) all.push(v);
    }
  // label precision follows the smallest tick shown
  return { ticks: all, step: all.length ? Math.pow(10, Math.floor(Math.log10(all[0]))) : hi - lo };
}
