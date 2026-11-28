/**
 * Options-chain analytics: smile, term structure, risk reversals, GEX,
 * max pain, put/call ratios, expected move, payoff/scenario analysis and
 * options-flow scoring.
 *
 * Positioning estimates (GEX, DEX, vanna/charm exposure) REQUIRE an assumption
 * about who is long/short the open interest. Exchanges do not publish this.
 * Every exposure result carries the assumption used.
 */
import { black76, yearFrac, type OptType } from './blackscholes';

export interface OptionQuote {
  name: string;
  expiry: number; // ms
  strike: number;
  type: OptType;
  bid: number; // in underlying units (BTC) on Deribit; NaN if none
  ask: number;
  mark: number;
  markIv: number; // decimal, e.g. 0.55
  bidIv?: number;
  askIv?: number;
  oi: number; // contracts (1 contract = 1 underlying on Deribit)
  volume: number; // 24h contracts
  volumeUsd?: number;
  underlying: number; // forward/futures price for this expiry
  index: number; // spot index
  last?: number;
}

export type DealerAssumption = 'classic' | 'dealer-short-all' | 'flow';

export const DEALER_ASSUMPTIONS: Record<DealerAssumption, string> = {
  classic: 'Dealers LONG calls, SHORT puts (customers overwrite calls & buy puts). Call GEX +, put GEX −. Common equity-market convention; unverified for crypto.',
  'dealer-short-all': 'Dealers SHORT all open interest (customers net long options). All GEX negative.',
  flow: 'Dealer side estimated from the sign of observed taker flow per contract (Deribit-reported taker direction). Contracts with no observed flow are excluded. Opening vs closing is unknown.',
};

export interface Greeked extends OptionQuote {
  T: number;
  delta: number;
  gamma: number;
  vega: number;
  theta: number;
  vanna: number;
  charm: number;
  moneyness: number; // ln(K/F)
}

export function greekChain(q: OptionQuote[], now: number): Greeked[] {
  return q.map((o) => {
    const T = yearFrac(now, o.expiry);
    const g = black76(o.type, o.underlying, o.strike, T, o.markIv);
    return { ...o, T, delta: g.delta, gamma: g.gamma, vega: g.vega, theta: g.theta, vanna: g.vanna, charm: g.charm, moneyness: Math.log(o.strike / o.underlying) };
  });
}

export function expiries(q: { expiry: number }[]): number[] {
  return [...new Set(q.map((o) => o.expiry))].sort((a, b) => a - b);
}

/** linear interpolation of IV at a given strike on one expiry's smile */
export function ivAtStrike(smile: { strike: number; iv: number }[], K: number): number {
  const s = smile.filter((x) => isFinite(x.iv) && x.iv > 0).sort((a, b) => a.strike - b.strike);
  if (!s.length) return NaN;
  if (K <= s[0].strike) return s[0].iv;
  if (K >= s[s.length - 1].strike) return s[s.length - 1].iv;
  for (let i = 1; i < s.length; i++)
    if (K <= s[i].strike) {
      const f = (K - s[i - 1].strike) / (s[i].strike - s[i - 1].strike);
      return s[i - 1].iv + f * (s[i].iv - s[i - 1].iv);
    }
  return NaN;
}

/**
 * Smile per expiry using OTM options (puts below F, calls above F) — the
 * market-standard way to build a single smile from both wings.
 */
export function smile(chain: Greeked[], expiry: number) {
  const ex = chain.filter((o) => o.expiry === expiry && o.markIv > 0);
  const byK = new Map<number, Greeked>();
  for (const o of ex) {
    const otm = o.type === 'C' ? o.strike >= o.underlying : o.strike < o.underlying;
    if (otm) byK.set(o.strike, o);
  }
  return [...byK.values()].sort((a, b) => a.strike - b.strike).map((o) => ({ strike: o.strike, iv: o.markIv, delta: o.delta, type: o.type, moneyness: o.moneyness }));
}

export function atmIv(chain: Greeked[], expiry: number): number {
  const s = smile(chain, expiry);
  const F = chain.find((o) => o.expiry === expiry)?.underlying ?? NaN;
  return ivAtStrike(s, F);
}

export function termStructure(chain: Greeked[], now: number) {
  return expiries(chain).map((e) => {
    const F = chain.find((o) => o.expiry === e)!.underlying;
    const iv = atmIv(chain, e);
    const T = yearFrac(now, e);
    return { expiry: e, T, atmIv: iv, forward: F, ...skewMetrics(chain, e), expectedMove: F * iv * Math.sqrt(T) };
  });
}

/** 25-delta risk reversal and butterfly (call25 − put25; (call25+put25)/2 − ATM) */
export function skewMetrics(chain: Greeked[], expiry: number) {
  const ex = chain.filter((o) => o.expiry === expiry && o.markIv > 0);
  const atDelta = (type: OptType, target: number) => {
    const c = ex.filter((o) => o.type === type).sort((a, b) => a.delta - b.delta);
    for (let i = 1; i < c.length; i++) {
      const a = c[i - 1],
        b = c[i];
      if ((a.delta - target) * (b.delta - target) <= 0 && a.delta !== b.delta) {
        const f = (target - a.delta) / (b.delta - a.delta);
        return a.markIv + f * (b.markIv - a.markIv);
      }
    }
    return NaN;
  };
  const c25 = atDelta('C', 0.25),
    p25 = atDelta('P', -0.25);
  const atm = atmIv(chain, expiry);
  return { rr25: c25 - p25, bf25: (c25 + p25) / 2 - atm, c25, p25 };
}

export interface ExposureRow {
  strike: number;
  callGex: number;
  putGex: number;
  net: number;
  callOi: number;
  putOi: number;
  dex: number;
  vannaEx: number;
  charmEx: number;
}

/**
 * Dollar gamma exposure per 1% move:  GEX = Γ · OI · mult · S² · 0.01 · sign
 * dex = Δ · OI · mult · S · sign, vanna/charm exposure analogous (per 1 vol pt / per day).
 */
export function gammaExposure(chain: Greeked[], spot: number, assumption: DealerAssumption, flowSign?: Map<string, number>, expiryFilter?: number) {
  const rows = new Map<number, ExposureRow>();
  for (const o of chain) {
    if (expiryFilter && o.expiry !== expiryFilter) continue;
    if (!(o.oi > 0) || !isFinite(o.gamma)) continue;
    let sign: number;
    if (assumption === 'classic') sign = o.type === 'C' ? 1 : -1;
    else if (assumption === 'dealer-short-all') sign = -1;
    else {
      const f = flowSign?.get(o.name);
      if (!f) continue;
      sign = -Math.sign(f); // customers net bought (f>0) => dealers short
    }
    let r = rows.get(o.strike);
    if (!r) rows.set(o.strike, (r = { strike: o.strike, callGex: 0, putGex: 0, net: 0, callOi: 0, putOi: 0, dex: 0, vannaEx: 0, charmEx: 0 }));
    const g = sign * o.gamma * o.oi * spot * spot * 0.01;
    if (o.type === 'C') {
      r.callGex += g;
      r.callOi += o.oi;
    } else {
      r.putGex += g;
      r.putOi += o.oi;
    }
    r.net += g;
    r.dex += sign * o.delta * o.oi * spot;
    r.vannaEx += sign * o.vanna * o.oi * spot * 0.01;
    r.charmEx += (sign * o.charm * o.oi * spot) / 365;
  }
  const list = [...rows.values()].sort((a, b) => a.strike - b.strike);
  const total = list.reduce((s, r) => s + r.net, 0);
  return { rows: list, total, flip: gammaFlip(chain, spot, assumption, flowSign, expiryFilter), assumption: DEALER_ASSUMPTIONS[assumption] };
}

/** spot level where total dealer GEX changes sign (re-computing gamma at each hypothetical spot) */
export function gammaFlip(chain: Greeked[], spot: number, assumption: DealerAssumption, flowSign?: Map<string, number>, expiryFilter?: number): number {
  const totalAt = (S: number) => {
    let t = 0;
    for (const o of chain) {
      if (expiryFilter && o.expiry !== expiryFilter) continue;
      if (!(o.oi > 0) || !(o.T > 0)) continue;
      let sign: number;
      if (assumption === 'classic') sign = o.type === 'C' ? 1 : -1;
      else if (assumption === 'dealer-short-all') sign = -1;
      else {
        const f = flowSign?.get(o.name);
        if (!f) continue;
        sign = -Math.sign(f);
      }
      const F = (o.underlying * S) / spot; // shift forward proportionally
      t += sign * black76(o.type, F, o.strike, o.T, o.markIv).gamma * o.oi * S * S * 0.01;
    }
    return t;
  };
  let prevS = spot * 0.7,
    prev = totalAt(prevS);
  for (let k = 1; k <= 60; k++) {
    const S = spot * (0.7 + (0.6 * k) / 60);
    const v = totalAt(S);
    if (prev === 0 || Math.sign(v) !== Math.sign(prev)) {
      // linear interpolate
      return prevS + ((S - prevS) * Math.abs(prev)) / (Math.abs(prev) + Math.abs(v));
    }
    prev = v;
    prevS = S;
  }
  return NaN;
}

/**
 * Max pain (descriptive, NOT predictive): the settlement price that minimises
 * the total intrinsic value paid to option holders for one expiry.
 */
export function maxPain(chain: OptionQuote[], expiry: number) {
  const ex = chain.filter((o) => o.expiry === expiry);
  const strikes = [...new Set(ex.map((o) => o.strike))].sort((a, b) => a - b);
  let best = NaN,
    bestPay = Infinity;
  const curve: { strike: number; payout: number }[] = [];
  for (const S of strikes) {
    let pay = 0;
    for (const o of ex) pay += o.oi * Math.max(0, o.type === 'C' ? S - o.strike : o.strike - S);
    curve.push({ strike: S, payout: pay });
    if (pay < bestPay) {
      bestPay = pay;
      best = S;
    }
  }
  return { strike: best, curve };
}

export function putCallRatios(chain: OptionQuote[], expiry?: number) {
  let cOi = 0,
    pOi = 0,
    cV = 0,
    pV = 0;
  for (const o of chain) {
    if (expiry && o.expiry !== expiry) continue;
    if (o.type === 'C') {
      cOi += o.oi;
      cV += o.volume;
    } else {
      pOi += o.oi;
      pV += o.volume;
    }
  }
  return { oi: pOi / cOi, volume: pV / cV, callOi: cOi, putOi: pOi, callVol: cV, putVol: pV };
}

// ─────────────────────────── strategy / payoff ───────────────────────────

export interface Leg {
  type: OptType | 'F'; // F = underlying/future
  strike: number;
  expiry: number;
  qty: number; // + long, − short
  price: number; // entry premium per unit, USD (for F: entry price)
  iv: number;
}

/** P&L in USD at underlying price S, at time `at` (ms), with IV shift (absolute vol points) */
export function legPnl(l: Leg, S: number, at: number, ivShift = 0, r = 0): number {
  if (l.type === 'F') return l.qty * (S - l.price);
  const T = yearFrac(at, l.expiry);
  const v = T <= 0 ? Math.max(0, l.type === 'C' ? S - l.strike : l.strike - S) : black76(l.type, S, l.strike, T, Math.max(0.01, l.iv + ivShift), r).price;
  return l.qty * (v - l.price);
}

export function payoffCurve(legs: Leg[], lo: number, hi: number, at: number, ivShift = 0, n = 200) {
  const pts: { S: number; pnl: number; expiry: number }[] = [];
  const lastExp = Math.max(...legs.map((l) => l.expiry));
  for (let i = 0; i <= n; i++) {
    const S = lo + ((hi - lo) * i) / n;
    pts.push({ S, pnl: legs.reduce((s, l) => s + legPnl(l, S, at, ivShift), 0), expiry: legs.reduce((s, l) => s + legPnl(l, S, lastExp, 0), 0) });
  }
  return pts;
}

export function positionGreeks(legs: Leg[], S: number, at: number) {
  let delta = 0,
    gamma = 0,
    vega = 0,
    theta = 0;
  for (const l of legs) {
    if (l.type === 'F') {
      delta += l.qty;
      continue;
    }
    const g = black76(l.type, S, l.strike, yearFrac(at, l.expiry), l.iv);
    delta += l.qty * g.delta;
    gamma += l.qty * g.gamma;
    vega += (l.qty * g.vega) / 100;
    theta += (l.qty * g.theta) / 365;
  }
  return { delta, gamma, vega, theta };
}

// ──────────────────────────────── flow ────────────────────────────────

export interface OptionTrade {
  ts: number;
  name: string;
  expiry: number;
  strike: number;
  type: OptType;
  /** exchange-reported taker direction */
  direction: 'buy' | 'sell';
  size: number; // contracts
  price: number; // in underlying units
  iv: number;
  index: number;
  block: boolean;
  premiumUsd: number;
  delta?: number;
}

/**
 * Unusual-activity score. All components are observable:
 *   size percentile, premium USD, size / open interest, block-trade flag.
 * "Directional estimate" = sign(taker direction × option delta) — an ESTIMATE:
 * the taker could be closing a position, hedging, or part of a spread.
 */
export function flowScore(t: OptionTrade, oi: number, sizeP95: number) {
  const volOi = oi > 0 ? t.size / oi : Infinity;
  let score = 0;
  if (t.size >= sizeP95) score += 1;
  if (t.premiumUsd >= 100_000) score += 1;
  if (t.premiumUsd >= 1_000_000) score += 1;
  if (volOi >= 0.25) score += 1;
  if (t.block) score += 1;
  const dirEst = (t.direction === 'buy' ? 1 : -1) * Math.sign(t.delta ?? (t.type === 'C' ? 1 : -1));
  return { score, volOi, directional: dirEst > 0 ? 'bullish-est' : 'bearish-est' };
}
