import { describe, it, expect } from 'vitest';
import { black76, impliedVol, ncdf } from '../src/options/blackscholes';
import { maxPain, gammaExposure, greekChain, smile, ivAtStrike, putCallRatios, payoffCurve, skewMetrics, type OptionQuote } from '../src/options/analytics';

describe('normal CDF', () => {
  it('matches known values', () => {
    expect(ncdf(0)).toBeCloseTo(0.5, 7);
    expect(ncdf(1.96)).toBeCloseTo(0.9750021, 6);
    expect(ncdf(-1)).toBeCloseTo(0.1586553, 6);
  });
});

describe('Black-76', () => {
  // Reference: Hull, Options Futures & Other Derivatives — Black's model example:
  // F=20, K=20, r=9%, T=4/12, σ=25% → call ≈ 1.1166 (Hull Example 18.6 gives 1.12)
  it('Hull example price', () => {
    const g = black76('C', 20, 20, 4 / 12, 0.25, 0.09);
    expect(g.price).toBeCloseTo(1.1166, 3);
  });

  it('put-call parity: C − P = e^{−rT}(F − K)', () => {
    for (const [F, K, T, s, r] of [[100, 90, 0.5, 0.3, 0.02], [60000, 65000, 0.1, 0.55, 0], [1, 2, 2, 1.2, 0.05]]) {
      const c = black76('C', F, K, T, s, r).price,
        p = black76('P', F, K, T, s, r).price;
      expect(c - p).toBeCloseTo(Math.exp(-r * T) * (F - K), 8);
    }
  });

  it('greeks match finite differences', () => {
    const F = 60000,
      K = 62000,
      T = 0.08,
      s = 0.6,
      r = 0.01;
    for (const type of ['C', 'P'] as const) {
      const g = black76(type, F, K, T, s, r);
      const h = F * 1e-4;
      const up = black76(type, F + h, K, T, s, r),
        dn = black76(type, F - h, K, T, s, r);
      expect(g.delta).toBeCloseTo((up.price - dn.price) / (2 * h), 6);
      expect(g.gamma).toBeCloseTo((up.price - 2 * g.price + dn.price) / (h * h), 8);
      const vs = 1e-5;
      expect(g.vega).toBeCloseTo((black76(type, F, K, T, s + vs, r).price - black76(type, F, K, T, s - vs, r).price) / (2 * vs), 3);
      const dt = 1e-6;
      expect(g.theta).toBeCloseTo(-(black76(type, F, K, T + dt, s, r).price - black76(type, F, K, T - dt, s, r).price) / (2 * dt), 1);
      expect(g.vanna).toBeCloseTo((black76(type, F, K, T, s + vs, r).delta - black76(type, F, K, T, s - vs, r).delta) / (2 * vs), 5);
      expect(g.charm).toBeCloseTo(-(black76(type, F, K, T + dt, s, r).delta - black76(type, F, K, T - dt, s, r).delta) / (2 * dt), 4);
    }
  });

  it('implied vol round-trips', () => {
    for (const s of [0.05, 0.3, 0.8, 2.5]) {
      for (const K of [40000, 60000, 90000]) {
        const p = black76('C', 60000, K, 0.25, s).price;
        if (p - Math.max(0, 60000 - K) < 1e-4) continue; // no time value → IV not identifiable
        expect(impliedVol('C', p, 60000, K, 0.25)).toBeCloseTo(s, 5);
      }
    }
  });
  it('implied vol rejects arbitrage-violating prices', () => {
    expect(impliedVol('C', 1, 100, 50, 1)).toBeNaN(); // below intrinsic 50
    expect(impliedVol('C', 101, 100, 50, 1)).toBeNaN(); // above forward
  });
});

const now = Date.UTC(2026, 0, 1);
const exp = now + 30 * 86400_000;
const q = (type: 'C' | 'P', K: number, oi: number, iv = 0.6): OptionQuote => ({ name: `X-${K}-${type}`, expiry: exp, strike: K, type, bid: NaN, ask: NaN, mark: 0, markIv: iv, oi, volume: oi / 10, underlying: 100, index: 100 });

describe('chain analytics', () => {
  const chain = [q('C', 90, 10), q('P', 90, 50), q('C', 100, 40), q('P', 100, 40), q('C', 110, 80), q('P', 110, 5)];

  it('max pain = strike minimising holder payout', () => {
    // payout(S) = Σ oi·max(0,S−K) calls + Σ oi·max(0,K−S) puts
    // S=90: calls 0; puts 40*10+5*20=500 → 500
    // S=100: calls 10*10=100; puts 5*10=50 → 150
    // S=110: calls 10*20+40*10=600; puts 0 → 600
    const mp = maxPain(chain, exp);
    expect(mp.strike).toBe(100);
    expect(mp.curve.find((c) => c.strike === 100)!.payout).toBe(150);
  });

  it('put/call ratios', () => {
    const r = putCallRatios(chain);
    expect(r.oi).toBeCloseTo(95 / 130, 12);
  });

  it('GEX classic sign convention: calls +, puts −', () => {
    const g = greekChain(chain, now);
    const ex = gammaExposure(g, 100, 'classic');
    const r100 = ex.rows.find((r) => r.strike === 100)!;
    expect(r100.callGex).toBeGreaterThan(0);
    expect(r100.putGex).toBeLessThan(0);
    expect(r100.callGex + r100.putGex).toBeCloseTo(0, 6); // same OI, same gamma at the same strike
    expect(ex.assumption).toMatch(/LONG calls/);
    expect(gammaExposure(g, 100, 'dealer-short-all').total).toBeLessThan(0);
  });

  it('smile uses OTM wings and interpolates', () => {
    const g = greekChain([q('C', 90, 1, 0.7), q('P', 90, 1, 0.8), q('C', 110, 1, 0.5), q('P', 110, 1, 0.9)], now);
    const s = smile(g, exp);
    expect(s).toEqual([expect.objectContaining({ strike: 90, iv: 0.8, type: 'P' }), expect.objectContaining({ strike: 110, iv: 0.5, type: 'C' })]);
    expect(ivAtStrike(s, 100)).toBeCloseTo(0.65, 12);
  });

  it('25d risk reversal sign reflects put skew', () => {
    const strikes = [70, 80, 90, 100, 110, 120, 130];
    const ch: OptionQuote[] = [];
    for (const K of strikes) {
      const iv = 0.6 + (100 - K) * 0.004; // higher IV for low strikes → put skew
      ch.push(q('C', K, 1, iv), q('P', K, 1, iv));
    }
    const sm = skewMetrics(greekChain(ch, now), exp);
    expect(sm.rr25).toBeLessThan(0);
  });

  it('payoff of a long call at expiry', () => {
    const pts = payoffCurve([{ type: 'C', strike: 100, expiry: exp, qty: 1, price: 5, iv: 0.6 }], 80, 120, exp, 0, 4);
    expect(pts.map((p) => p.expiry)).toEqual([-5, -5, -5, 5, 15]);
  });
});
