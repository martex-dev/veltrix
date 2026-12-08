/**
 * Divergence between price and cumulative volume delta: price makes a higher swing high while CVD
 * makes a lower one (bearish), or a lower swing low while CVD makes a higher one (bullish).
 *
 * A swing is a bar whose high (low) is not exceeded by the `n` bars on either side, so a divergence
 * is known `n` bars after it happened (`ci`); nothing here looks ahead of that.
 */
export interface DivBar {
  h: number;
  l: number;
  /** delta of the bar */
  delta: number;
  /** highest and lowest running delta inside the bar (0 at its start), when known */
  maxDelta?: number;
  minDelta?: number;
}

export interface CvdDivergence {
  side: 'bearish' | 'bullish';
  /** bars of the earlier and the later swing */
  j: number;
  i: number;
  /** bar at which it became known */
  ci: number;
  p0: number;
  p1: number;
  cvd0: number;
  cvd1: number;
}

export interface CvdDivOptions {
  /** bars on either side of a swing */
  n: number;
  /** the two swings may be at most this many bars apart */
  maxGap: number;
}

/** the last bar may still be forming: leave it out of `bars` if only finished bars should count */
export function cvdDivergences(bars: DivBar[], o: CvdDivOptions): CvdDivergence[] {
  const n = Math.max(1, Math.round(o.n)),
    out: CvdDivergence[] = [];
  if (bars.length < 2 * n + 2) return out;
  const hi: number[] = [],
    lo: number[] = [];
  let c = 0;
  for (const b of bars) {
    const end = c + b.delta;
    hi.push(Math.max(end, c + (b.maxDelta ?? Math.max(0, b.delta))));
    lo.push(Math.min(end, c + (b.minDelta ?? Math.min(0, b.delta))));
    c = end;
  }
  // delta often peaks a bar before or after price does
  const near = (a: number[], i: number, f: (...x: number[]) => number) => f(...a.slice(Math.max(0, i - 1), i + 2));
  const swing = (i: number, up: boolean) => {
    for (let k = 1; k <= n; k++) {
      const a = bars[i - k],
        z = bars[i + k];
      // of equal extremes side by side the first one is the swing
      if (up ? a.h >= bars[i].h || z.h > bars[i].h : a.l <= bars[i].l || z.l < bars[i].l) return false;
    }
    return true;
  };
  for (const up of [true, false]) {
    let j = -1;
    for (let i = n; i + n < bars.length; i++) {
      if (!swing(i, up)) continue;
      if (j >= 0 && i - j <= o.maxGap) {
        const p0 = up ? bars[j].h : bars[j].l,
          p1 = up ? bars[i].h : bars[i].l;
        const c0 = up ? near(hi, j, Math.max) : near(lo, j, Math.min),
          c1 = up ? near(hi, i, Math.max) : near(lo, i, Math.min);
        if (up ? p1 > p0 && c1 < c0 : p1 < p0 && c1 > c0) out.push({ side: up ? 'bearish' : 'bullish', j, i, ci: i + n, p0, p1, cvd0: c0, cvd1: c1 });
      }
      j = i;
    }
  }
  return out.sort((a, b) => a.ci - b.ci);
}

export const divText = (d: CvdDivergence) => (d.side === 'bearish' ? 'price higher high, CVD lower high' : 'price lower low, CVD higher low');
