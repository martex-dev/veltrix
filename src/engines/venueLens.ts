/**
 * Venue Lens: one asset on every venue at once, prices brought to USD.
 *  - composite price: median of the SPOT venues' USD mids weighted by what they traded, the way exchanges build the
 *    index of a perpetual (regional KRW markets left out, so the Korea premium shows as a premium instead of moving
 *    the reference). A perpetual's premium against it is that perpetual's basis. Without spot books, every venue counts;
 *  - premium of every venue against the composite, sampled every second;
 *  - aggressive flow per venue (USD notional bought and sold by takers) in one-second buckets;
 *  - lead/lag: cross-correlation of each venue's mid returns with the average of the others at lags of ±2 s.
 *    A peak at a positive lag means the venue moved first. It is a statistic over the last minutes and needs price
 *    movement; with too few changes it says so instead of naming a leader.
 */

export interface LensRow {
  venue: string;
  type: 'spot' | 'perp';
  /** regional market (KRW): shown, but kept out of the composite */
  regional?: boolean;
  usdMid: number;
  weight: number;
}

/** weighted median: the value at which half of the weight lies on either side */
export function weightedMedian(vals: { v: number; w: number }[]): number {
  const xs = vals.filter((x) => Number.isFinite(x.v) && x.w > 0).sort((a, b) => a.v - b.v);
  const tot = xs.reduce((a, x) => a + x.w, 0);
  if (!xs.length || !(tot > 0)) return NaN;
  let acc = 0;
  for (const x of xs) {
    acc += x.w;
    if (acc >= tot / 2) return x.v;
  }
  return xs[xs.length - 1].v;
}

/** composite USD price; venues that traded nothing yet count with a small equal weight so a quiet start still has one */
export function compositePrice(rows: LensRow[]): number {
  const all = rows.filter((r) => !r.regional && Number.isFinite(r.usdMid) && r.usdMid > 0);
  const spot = all.filter((r) => r.type === 'spot');
  const use = spot.length ? spot : all;
  const tot = use.reduce((a, r) => a + r.weight, 0);
  const floor = tot > 0 ? tot * 0.01 : 1;
  return weightedMedian(use.map((r) => ({ v: r.usdMid, w: r.weight + floor })));
}

/** premium in basis points */
export const bps = (px: number, ref: number) => (px > 0 && ref > 0 ? (px / ref - 1) * 1e4 : NaN);

/** one-second buckets of taker notional per venue, kept for `seconds` */
export class VenueFlow {
  private buckets = new Map<string, { t0: number; buy: Float64Array; sell: Float64Array }>();
  constructor(readonly seconds = 3600) {}
  private get(venue: string) {
    let b = this.buckets.get(venue);
    if (!b) this.buckets.set(venue, (b = { t0: 0, buy: new Float64Array(this.seconds), sell: new Float64Array(this.seconds) }));
    return b;
  }
  add(venue: string, ts: number, usd: number, side: 'buy' | 'sell') {
    if (!(usd > 0)) return;
    const b = this.get(venue);
    const s = Math.floor(ts / 1000);
    // clear buckets that rolled over since the last write
    if (s - b.t0 >= this.seconds) {
      b.buy.fill(0);
      b.sell.fill(0);
    } else for (let k = b.t0 + 1; k <= s; k++) (b.buy[k % this.seconds] = 0), (b.sell[k % this.seconds] = 0);
    if (s > b.t0) b.t0 = s;
    if (b.t0 - s >= this.seconds) return; // older than the window
    (side === 'buy' ? b.buy : b.sell)[s % this.seconds] += usd;
  }
  /** taker buy and sell notional of a venue over the last `win` seconds before `now` */
  sums(venue: string, now: number, win: number) {
    const b = this.buckets.get(venue);
    let buy = 0,
      sell = 0;
    if (!b) return { buy, sell };
    const s = Math.floor(now / 1000);
    for (let k = Math.max(s - win + 1, b.t0 - this.seconds + 1); k <= Math.min(s, b.t0); k++) {
      buy += b.buy[((k % this.seconds) + this.seconds) % this.seconds];
      sell += b.sell[((k % this.seconds) + this.seconds) % this.seconds];
    }
    return { buy, sell };
  }
  /** cumulative delta (buy − sell) of a set of venues, one point per `step` seconds over the last `win` seconds */
  cvd(venues: string[], now: number, win: number, step = 5): { t: number; v: number }[] {
    const s = Math.floor(now / 1000);
    const out: { t: number; v: number }[] = [];
    let acc = 0;
    for (let k = s - win + 1; k <= s; k++) {
      for (const v of venues) {
        const b = this.buckets.get(v);
        if (!b || k > b.t0 || k <= b.t0 - this.seconds) continue;
        const i = ((k % this.seconds) + this.seconds) % this.seconds;
        acc += b.buy[i] - b.sell[i];
      }
      if ((k - (s - win + 1)) % step === step - 1) out.push({ t: k * 1000, v: acc });
    }
    return out;
  }
}

/** mid samples on a fixed grid for lead/lag */
export class LeadLag {
  private mids = new Map<string, Float64Array>();
  private n = 0;
  constructor(
    readonly stepMs = 200,
    readonly size = 1500,
  ) {}
  /** one sample of every venue's USD mid (NaN when unknown) */
  push(mids: Map<string, number>) {
    for (const v of mids.keys()) if (!this.mids.has(v)) this.mids.set(v, new Float64Array(this.size).fill(NaN));
    const i = this.n % this.size;
    for (const [v, a] of this.mids) a[i] = Math.log(mids.get(v) ?? NaN);
    this.n++;
  }
  get samples() {
    return Math.min(this.n, this.size);
  }
  /** returns of a venue in time order (oldest first) */
  private returns(v: string): Float64Array {
    const a = this.mids.get(v)!;
    const m = this.samples;
    const out = new Float64Array(Math.max(0, m - 1));
    const start = this.n - m;
    for (let k = 1; k < m; k++) out[k - 1] = a[(start + k) % this.size] - a[(start + k - 1) % this.size];
    return out;
  }
  /**
   * lag (ms, positive = this venue moves first) at which its returns correlate best with the average return
   * of the other venues, and that correlation; NaN when the venue changed price fewer than `minMoves` times.
   */
  lead(venue: string, maxLagSteps = 10, minMoves = 20): { lagMs: number; corr: number; moves: number } {
    if (!this.mids.has(venue) || this.samples < 50) return { lagMs: NaN, corr: NaN, moves: 0 };
    const rv = this.returns(venue);
    const others = [...this.mids.keys()].filter((v) => v !== venue).map((v) => this.returns(v));
    if (!others.length) return { lagMs: NaN, corr: NaN, moves: 0 };
    const ro = new Float64Array(rv.length);
    for (let k = 0; k < rv.length; k++) {
      let s = 0,
        c = 0;
      for (const o of others)
        if (Number.isFinite(o[k])) {
          s += o[k];
          c++;
        }
      ro[k] = c ? s / c : NaN;
    }
    let moves = 0;
    for (const x of rv) if (Number.isFinite(x) && x !== 0) moves++;
    if (moves < minMoves) return { lagMs: NaN, corr: NaN, moves };
    let best = -Infinity,
      bestK = 0;
    for (let lag = -maxLagSteps; lag <= maxLagSteps; lag++) {
      const c = corrAt(rv, ro, lag);
      if (c > best) {
        best = c;
        bestK = lag;
      }
    }
    return { lagMs: bestK * this.stepMs, corr: best, moves };
  }
}

/** correlation of a[t] with b[t + lag] over the overlap, finite pairs only */
export function corrAt(a: ArrayLike<number>, b: ArrayLike<number>, lag: number): number {
  let n = 0,
    sa = 0,
    sb = 0,
    saa = 0,
    sbb = 0,
    sab = 0;
  for (let t = Math.max(0, -lag); t < a.length && t + lag < b.length; t++) {
    const x = a[t],
      y = b[t + lag];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    n++;
    sa += x;
    sb += y;
    saa += x * x;
    sbb += y * y;
    sab += x * y;
  }
  if (n < 10) return NaN;
  const cov = sab / n - (sa / n) * (sb / n);
  const va = saa / n - (sa / n) ** 2,
    vb = sbb / n - (sb / n) ** 2;
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : NaN;
}

/** premium history: one point a second per venue, for `seconds` */
export class PremiumHistory {
  t: number[] = [];
  series = new Map<string, number[]>();
  constructor(readonly seconds = 3600) {}
  push(t: number, prem: Map<string, number>) {
    if (this.t.length && t - this.t[this.t.length - 1] < 999) return;
    for (const v of prem.keys()) if (!this.series.has(v)) this.series.set(v, this.t.map(() => NaN));
    this.t.push(t);
    for (const [v, arr] of this.series) arr.push(prem.get(v) ?? NaN);
    if (this.t.length > this.seconds) {
      this.t.shift();
      for (const arr of this.series.values()) arr.shift();
    }
  }
}
