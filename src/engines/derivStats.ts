/**
 * Small derivatives calculations shown in the options and cross-exchange panels.
 */

/**
 * IV rank = (last − min) / (max − min) over the window; IV percentile = share of observations
 * at or below the last. Non-finite values are ignored; a flat or empty window gives NaN (unknown)
 * rather than a division by zero.
 */
export function ivRankPercentile(closes: number[]): { last: number; lo: number; hi: number; rank: number; pct: number } {
  const v = closes.filter((x) => Number.isFinite(x));
  if (!v.length) return { last: NaN, lo: NaN, hi: NaN, rank: NaN, pct: NaN };
  const last = v[v.length - 1];
  let lo = Infinity,
    hi = -Infinity;
  for (const x of v) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  return { last, lo, hi, rank: hi > lo ? (last - lo) / (hi - lo) : NaN, pct: v.filter((x) => x <= last).length / v.length };
}

/** funding per settlement interval → simple annual rate (8760 h a year) */
export const annualisedFunding = (funding: number, intervalH: number) => (intervalH > 0 ? funding * (8760 / intervalH) : NaN);

/** open-interest-weighted funding, normalised to an 8-hour interval; NaN without OI */
export function oiWeightedFunding8h(rows: { funding: number; intervalH: number; oiUsd: number }[]): number {
  let w = 0,
    s = 0;
  for (const r of rows) {
    if (!(r.oiUsd > 0) || !(r.intervalH > 0) || !Number.isFinite(r.funding)) continue;
    s += r.funding * (8 / r.intervalH) * r.oiUsd;
    w += r.oiUsd;
  }
  return w > 0 ? s / w : NaN;
}

/** notional of liquidated longs (sell orders) and shorts (buy orders) since a time */
export function liquidationTotals(list: { ts: number; side: 'buy' | 'sell'; price: number; size: number }[], since: number) {
  let longs = 0,
    shorts = 0;
  for (const l of list) {
    if (l.ts < since) continue;
    if (l.side === 'sell') longs += l.price * l.size;
    else shorts += l.price * l.size;
  }
  return { longs, shorts };
}
