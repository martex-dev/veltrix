/**
 * Bars ↔ time. Bars are drawn at equal spacing, but their times are only evenly spaced on time
 * charts: a Renko, Kagi or point-and-figure column can last a minute or a week. Positions between
 * two bars are interpolated between THEIR times; before the first and after the last bar the chart
 * interval is used.
 */
export interface Timed {
  t: number;
}

/** last bar that starts at or before t (0 if none) */
export function barAt(bars: Timed[], t: number): number {
  let lo = 0,
    hi = bars.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].t <= t) lo = m + 1;
    else hi = m;
  }
  return Math.max(0, lo - 1);
}

/** fractional bar position of a time */
export function indexOfTime(bars: Timed[], t: number, ivl: number): number {
  const n = bars.length;
  if (!n) return 0;
  if (t <= bars[0].t) return (t - bars[0].t) / ivl;
  const k = barAt(bars, t);
  if (k === n - 1) return k + (t - bars[k].t) / ivl;
  return k + (t - bars[k].t) / (bars[k + 1].t - bars[k].t);
}

/** time of a fractional bar position (inverse of indexOfTime) */
export function timeOfIndex(bars: Timed[], i: number, ivl: number): number {
  const n = bars.length;
  if (!n) return NaN;
  if (i <= 0) return bars[0].t + i * ivl;
  if (i >= n - 1) return bars[n - 1].t + (i - (n - 1)) * ivl;
  const k = Math.floor(i);
  return bars[k].t + (i - k) * (bars[k + 1].t - bars[k].t);
}

/** merge `add` into ascending candles: same time replaces, missing times are inserted */
export function mergeBars<T extends Timed>(have: T[], add: T[]): T[] {
  if (!add.length) return have;
  const m = new Map(have.map((b) => [b.t, b]));
  for (const b of add) m.set(b.t, b);
  return [...m.values()].sort((a, b) => a.t - b.t);
}
