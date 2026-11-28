/** Strategy templates (MotiveWave ships 30+ built-ins; these are Veltrix's core set). */
import * as I from '../engines/indicators';
import { compile } from '../engines/formula';
import type { Strategy } from './backtest';

export const STRATEGIES: Record<string, () => Strategy> = {
  'ma-cross': () => ({
    name: 'MA Crossover',
    params: { fast: 20, slow: 50, short: 1 },
    prepare: (d, p) => ({ f: I.ema(d.c, p.fast), s: I.ema(d.c, p.slow) }),
    onBar: (x, p) => {
      const i = x.i,
        f = x.ind.f,
        s = x.ind.s;
      if (!(i > 0) || isNaN(s[i - 1])) return null;
      if (f[i] > s[i] && f[i - 1] <= s[i - 1]) return { kind: 'target', fraction: 1 };
      if (f[i] < s[i] && f[i - 1] >= s[i - 1]) return p.short ? { kind: 'target', fraction: -1 } : { kind: 'flat' };
      return null;
    },
  }),
  'rsi-revert': () => ({
    name: 'RSI Mean Reversion',
    params: { n: 14, lo: 30, hi: 70, exit: 50 },
    prepare: (d, p) => ({ r: I.rsi(d.c, p.n) }),
    onBar: (x, p) => {
      const r = x.ind.r[x.i];
      if (isNaN(r)) return null;
      if (x.position === 0 && r < p.lo) return { kind: 'target', fraction: 1 };
      if (x.position === 0 && r > p.hi) return { kind: 'target', fraction: -1 };
      if (x.position > 0 && r >= p.exit) return { kind: 'flat' };
      if (x.position < 0 && r <= p.exit) return { kind: 'flat' };
      return null;
    },
  }),
  donchian: () => ({
    name: 'Donchian Breakout',
    params: { n: 20, exitN: 10, atrStop: 2 },
    prepare: (d, p) => ({ hi: I.highest(d.h, p.n), lo: I.lowest(d.l, p.n), xhi: I.highest(d.h, p.exitN), xlo: I.lowest(d.l, p.exitN), atr: I.atr(d.h, d.l, d.c, 14) }),
    onBar: (x, p) => {
      const i = x.i;
      if (i < 1) return null;
      const c = x.c[i],
        a = x.ind.atr[i];
      // breakout vs PREVIOUS channel (excludes current bar → no self-reference)
      if (x.position <= 0 && c > x.ind.hi[i - 1]) return { kind: 'target', fraction: 1, stop: c - p.atrStop * a };
      if (x.position >= 0 && c < x.ind.lo[i - 1]) return { kind: 'target', fraction: -1, stop: c + p.atrStop * a };
      if (x.position > 0 && c < x.ind.xlo[i - 1]) return { kind: 'flat' };
      if (x.position < 0 && c > x.ind.xhi[i - 1]) return { kind: 'flat' };
      return null;
    },
  }),
  'bb-breakout': () => ({
    name: 'Bollinger Squeeze Breakout',
    params: { n: 20, k: 2, squeeze: 0.04 },
    prepare: (d, p) => {
      const b = I.bollinger(d.c, p.n, p.k);
      return { u: b.upper, l: b.lower, m: b.mid, w: b.width };
    },
    onBar: (x, p) => {
      const i = x.i;
      if (i < 1 || isNaN(x.ind.w[i - 1])) return null;
      const c = x.c[i];
      const wasSqueezed = x.ind.w[i - 1] < p.squeeze;
      if (x.position === 0 && wasSqueezed && c > x.ind.u[i]) return { kind: 'target', fraction: 1 };
      if (x.position === 0 && wasSqueezed && c < x.ind.l[i]) return { kind: 'target', fraction: -1 };
      if (x.position > 0 && c < x.ind.m[i]) return { kind: 'flat' };
      if (x.position < 0 && c > x.ind.m[i]) return { kind: 'flat' };
      return null;
    },
  }),
  'cvd-trend': () => ({
    name: 'CVD Trend (taker delta)',
    params: { n: 20, fast: 10 },
    // uses exchange-reported taker-buy volume from klines → historical delta is real data
    prepare: (d, p) => {
      let s = 0;
      const cvd = d.vb.map((b, i) => (s += isNaN(b) ? 0 : 2 * b - d.v[i]));
      return { cvd, ma: I.ema(cvd, p.n), pma: I.ema(d.c, p.fast) };
    },
    onBar: (x) => {
      const i = x.i;
      if (i < 1 || isNaN(x.ind.ma[i])) return null;
      const up = x.ind.cvd[i] > x.ind.ma[i] && x.c[i] > x.ind.pma[i];
      const dn = x.ind.cvd[i] < x.ind.ma[i] && x.c[i] < x.ind.pma[i];
      if (up && x.position <= 0) return { kind: 'target', fraction: 1 };
      if (dn && x.position >= 0) return { kind: 'target', fraction: -1 };
      return null;
    },
  }),
};

/** user strategy from VFL expressions */
export function formulaStrategy(longEntry: string, longExit: string, shortEntry: string, shortExit: string): Strategy {
  const fs = [longEntry, longExit, shortEntry, shortExit].map((s) => (s.trim() ? compile(s) : null));
  return {
    name: 'Formula Strategy',
    params: {},
    prepare: (d) => {
      const out: Record<string, number[]> = {};
      fs.forEach((f, k) => {
        if (f) out['s' + k] = f(d);
      });
      return out;
    },
    onBar: (x) => {
      const g = (k: number) => !!x.ind['s' + k]?.[x.i];
      if (x.position > 0 && g(1)) return { kind: 'flat' };
      if (x.position < 0 && g(3)) return { kind: 'flat' };
      if (x.position <= 0 && g(0)) return { kind: 'target', fraction: 1 };
      if (x.position >= 0 && g(2)) return { kind: 'target', fraction: -1 };
      return null;
    },
  };
}
