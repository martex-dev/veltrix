/** Volatility cone, implied risk-neutral distribution and the gap between implied and realised volatility. */
import { black76 } from './blackscholes';
import { quantile, std, type S } from '../quant/stats';

export interface ConeRow {
  days: number;
  n: number;
  min: number;
  q10: number;
  q25: number;
  med: number;
  q75: number;
  q90: number;
  max: number;
  now: number;
}

/** annualised volatility of every window of `n` daily log returns, NaN until there are enough (365 days a year) */
export function rollingVol(r: S, n: number): S {
  return r.map((_, i) => (i + 1 < n ? NaN : std(r.slice(i + 1 - n, i + 1)) * Math.sqrt(365)));
}

/** range of realised volatility for several horizons, from daily log returns */
export function volCone(r: S, horizons: number[] = [7, 14, 30, 60, 90, 180]): ConeRow[] {
  return horizons
    .filter((d) => r.length >= d * 2)
    .map((days) => {
      const v = rollingVol(r, days).filter(isFinite);
      const q = (x: number) => quantile(v, x);
      return { days, n: v.length, min: q(0), q10: q(0.1), q25: q(0.25), med: q(0.5), q75: q(0.75), q90: q(0.9), max: q(1), now: v[v.length - 1] };
    });
}

/** volatility realised over the next `n` days, from each day (NaN at the end, where it is not known yet) */
export function forwardVol(r: S, n: number): S {
  return r.map((_, i) => (i + n >= r.length ? NaN : std(r.slice(i + 1, i + 1 + n)) * Math.sqrt(365)));
}

/**
 * Smooth volatility smile: locally weighted quadratic fit of IV against k = ln(K/F), flat beyond the
 * quoted strikes. Needed because the distribution is a second derivative, which a straight-line
 * interpolation between strikes turns into spikes.
 */
export function smoothSmile(pts: { k: number; iv: number }[], width: number): (k: number) => number {
  const p = pts.filter((q) => isFinite(q.k) && q.iv > 0).sort((a, b) => a.k - b.k);
  if (p.length < 3) return () => NaN;
  const lo = p[0].k,
    hi = p[p.length - 1].k;
  // distance from each strike to its fourth neighbour: the window has to be that wide to carry a curve
  const gap = p.map((q) => p.map((o) => Math.abs(o.k - q.k)).sort((a, b) => a - b)[Math.min(p.length - 1, 4)]);
  // window width and the turn into the flat part change gradually, as any kink would become a spike in the density
  const e = width / 2;
  const soft = (x: number) => (x > 40 ? x : Math.log1p(Math.exp(x)));
  return (k0) => {
    const k = lo + e * soft((hi - e * soft((hi - k0) / e) - lo) / e);
    let gw = 0,
      gs = 0;
    p.forEach((q, j) => {
      const w = 1 / (1 + ((k - q.k) / (2 * width)) ** 2) ** 2;
      gw += w;
      gs += w * gap[j];
    });
    const h = Math.hypot(width, gs / gw);
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0; // prettier-ignore
    for (const q of p) {
      const x = (q.k - k) / h;
      const w = Math.exp(-0.5 * x * x);
      s0 += w;
      s1 += w * x;
      s2 += w * x * x;
      s3 += w * x ** 3;
      s4 += w * x ** 4;
      t0 += w * q.iv;
      t1 += w * x * q.iv;
      t2 += w * x * x * q.iv;
    }
    const det = s0 * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s2 * s3) + s2 * (s1 * s3 - s2 * s2);
    if (Math.abs(det) < 1e-12) return t0 / s0;
    return (t0 * (s2 * s4 - s3 * s3) - s1 * (t1 * s4 - s3 * t2) + s2 * (t1 * s3 - s2 * t2)) / det;
  };
}

export interface ImpliedDist {
  x: number[];
  /** probability density per unit of price, normalised */
  pdf: number[];
  cdf: number[];
  mean: number;
  /** share of raw probability mass that came out negative (arbitrage or noise in the quotes) and was set to zero */
  bad: number;
  /** total probability before normalising; far from 1 means the strikes do not reach into the tails */
  mass: number;
  quote: [number, number];
}

/**
 * Risk-neutral distribution of the price at expiry, from the smile (Breeden–Litterman): the density
 * is the second derivative of the call price by strike. What option prices imply, not a forecast:
 * it includes the premium people pay for protection.
 */
export function impliedDistribution(quotes: { strike: number; iv: number }[], F: number, T: number, n = 400): ImpliedDist | null {
  const q = quotes.filter((x) => x.iv > 0 && x.strike > 0);
  if (q.length < 5 || !(F > 0) || !(T > 0)) return null;
  const near = q.reduce((a, b) => (Math.abs(b.strike - F) < Math.abs(a.strike - F) ? b : a));
  const sd = near.iv * Math.sqrt(T);
  const iv = smoothSmile(q.map((x) => ({ k: Math.log(x.strike / F), iv: x.iv })), 0.35 * sd);
  const ks = q.map((x) => Math.log(x.strike / F));
  const a = Math.max(-5 * sd, Math.min(...ks) - sd),
    b = Math.min(5 * sd, Math.max(...ks) + sd);
  const x = Array.from({ length: n }, (_, i) => F * Math.exp(a + ((b - a) * i) / (n - 1)));
  const call = (K: number) => black76('C', F, K, T, Math.max(0.01, iv(Math.log(K / F)))).price;
  const c = x.map(call);
  const pdf = new Array<number>(n).fill(0);
  let bad = 0,
    mass = 0;
  for (let i = 1; i < n - 1; i++) {
    const h1 = x[i] - x[i - 1],
      h2 = x[i + 1] - x[i];
    const d2 = (2 * (c[i - 1] * h2 - c[i] * (h1 + h2) + c[i + 1] * h1)) / (h1 * h2 * (h1 + h2));
    const w = (h1 + h2) / 2;
    if (d2 < 0) bad -= d2 * w;
    pdf[i] = Math.max(0, d2);
    mass += pdf[i] * w;
  }
  if (!(mass > 0)) return null;
  const cdf = new Array<number>(n).fill(0);
  let cum = 0,
    mean = 0;
  for (let i = 1; i < n - 1; i++) {
    const w = ((x[i + 1] - x[i - 1]) / 2) * (pdf[i] / mass);
    pdf[i] /= mass;
    cdf[i] = cum + w / 2;
    cum += w;
    mean += w * x[i];
  }
  cdf[n - 1] = 1;
  return { x, pdf, cdf, mean, bad: bad / (mass + bad), mass, quote: [Math.min(...q.map((z) => z.strike)), Math.max(...q.map((z) => z.strike))] };
}

/** implied probability of ending above K */
export function probAbove(d: ImpliedDist, K: number): number {
  if (K <= d.x[0]) return 1;
  for (let i = 1; i < d.x.length; i++) if (K <= d.x[i]) return 1 - (d.cdf[i - 1] + ((d.cdf[i] - d.cdf[i - 1]) * (K - d.x[i - 1])) / (d.x[i] - d.x[i - 1]));
  return 0;
}

/** price below which a share `p` of the implied distribution lies */
export function distQuantile(d: ImpliedDist, p: number): number {
  for (let i = 1; i < d.x.length; i++) if (d.cdf[i] >= p) return d.x[i - 1] + ((d.x[i] - d.x[i - 1]) * (p - d.cdf[i - 1])) / (d.cdf[i] - d.cdf[i - 1] || 1);
  return NaN;
}
