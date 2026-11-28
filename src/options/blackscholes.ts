/**
 * Option pricing — Black-76 (options on a forward/futures price).
 *
 * Deribit options settle against the index but are priced off the futures of
 * the same expiry (`underlying_price` in the API), with interest rate 0; so
 * Black-76 with F = underlying_price and r = 0 is the correct model. With
 * r > 0 the results are discounted by e^{-rT}. Generalised Black–Scholes on spot
 * is obtained by F = S·e^{(r−q)T}.
 *
 * Greek units (per 1 unit of underlying, T in years):
 *   delta  ∂V/∂F (discounted)        gamma ∂²V/∂F²
 *   vega   ∂V/∂σ per 1.00 vol        theta ∂V/∂t per YEAR (divide by 365 for daily)
 *   rho    ∂V/∂r                     vanna ∂²V/∂F∂σ      charm ∂delta/∂t per year
 */
export type OptType = 'C' | 'P';

const SQRT2PI = Math.sqrt(2 * Math.PI);
export const npdf = (x: number) => Math.exp(-0.5 * x * x) / SQRT2PI;

/**
 * Standard normal CDF — Hart (1968) double-precision algorithm as given by
 * G. West, "Better approximations to cumulative normal functions" (2005).
 * Accurate to ~1e-15 (double precision) across the real line.
 */
export function ncdf(x: number): number {
  const a = Math.abs(x);
  let c: number;
  if (a > 37) c = 0;
  else {
    const e = Math.exp((-a * a) / 2);
    if (a < 7.07106781186547) {
      let b = 3.52624965998911e-2 * a + 0.700383064443688;
      b = b * a + 6.37396220353165;
      b = b * a + 33.912866078383;
      b = b * a + 112.079291497871;
      b = b * a + 221.213596169931;
      b = b * a + 220.206867912376;
      c = e * b;
      b = 8.83883476483184e-2 * a + 1.75566716318264;
      b = b * a + 16.064177579207;
      b = b * a + 86.7807322029461;
      b = b * a + 296.564248779674;
      b = b * a + 637.333633378831;
      b = b * a + 793.826512519948;
      b = b * a + 440.413735824752;
      c = c / b;
    } else {
      let b = a + 0.65;
      b = a + 4 / b;
      b = a + 3 / b;
      b = a + 2 / b;
      b = a + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  vega: number;
  theta: number;
  rho: number;
  vanna: number;
  charm: number;
  d1: number;
  d2: number;
}

export function black76(type: OptType, F: number, K: number, T: number, sigma: number, r = 0): Greeks {
  const df = Math.exp(-r * T);
  if (T <= 0 || sigma <= 0) {
    const intrinsic = Math.max(0, type === 'C' ? F - K : K - F) * df;
    const itm = type === 'C' ? F > K : F < K;
    return { price: intrinsic, delta: itm ? (type === 'C' ? df : -df) : 0, gamma: 0, vega: 0, theta: 0, rho: 0, vanna: 0, charm: 0, d1: NaN, d2: NaN };
  }
  const sT = Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / (sigma * sT);
  const d2 = d1 - sigma * sT;
  const pd1 = npdf(d1);
  let price: number, delta: number;
  if (type === 'C') {
    price = df * (F * ncdf(d1) - K * ncdf(d2));
    delta = df * ncdf(d1);
  } else {
    price = df * (K * ncdf(-d2) - F * ncdf(-d1));
    delta = -df * ncdf(-d1);
  }
  const gamma = (df * pd1) / (F * sigma * sT);
  const vega = df * F * pd1 * sT;
  // theta (calendar, per year): -∂V/∂T
  const theta = -((df * F * pd1 * sigma) / (2 * sT)) + r * price;
  const rho = -T * price;
  const vanna = (-df * pd1 * d2) / sigma;
  // charm: d(delta)/dt (per year) = -∂delta/∂T ; for r=0: -pd1 * (-(d2)/(2T)) ... general form below
  const dd1dT = (-Math.log(F / K)) / (2 * sigma * T * sT) + sigma / (4 * sT);
  const charmCall = -(-r * df * ncdf(d1) + df * pd1 * dd1dT);
  const charm = type === 'C' ? charmCall : charmCall - r * df; // put: delta_p = delta_c - df  => d/dt(-df) = -r*df
  return { price, delta, gamma, vega, theta, rho, vanna, charm, d1, d2 };
}

/**
 * Implied volatility from price via safeguarded Newton (falls back to bisection).
 * Returns NaN when the price is outside no-arbitrage bounds.
 */
export function impliedVol(type: OptType, price: number, F: number, K: number, T: number, r = 0, tol = 1e-8): number {
  const df = Math.exp(-r * T);
  const intrinsic = Math.max(0, type === 'C' ? F - K : K - F) * df;
  const upper = type === 'C' ? F * df : K * df;
  if (!(price > intrinsic - 1e-12) || price >= upper || T <= 0) return NaN;
  if (price - intrinsic < 1e-12) return 0;
  let lo = 1e-6,
    hi = 10,
    s = 0.6;
  for (let i = 0; i < 100; i++) {
    const g = black76(type, F, K, T, s, r);
    const diff = g.price - price;
    if (Math.abs(diff) < tol) return s;
    if (diff > 0) hi = s;
    else lo = s;
    let ns = g.vega > 1e-12 ? s - diff / g.vega : NaN;
    if (!(ns > lo && ns < hi)) ns = (lo + hi) / 2;
    s = ns;
  }
  return s;
}

/** year fraction between now and expiry (ACT/365) */
export function yearFrac(now: number, expiry: number) {
  return Math.max(0, (expiry - now) / (365 * 86400_000));
}
