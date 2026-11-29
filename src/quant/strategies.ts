/** Strategy templates (MotiveWave ships 30+ built-ins; these are Veltrix's core set). */
import * as I from '../engines/indicators';
import * as MW from '../engines/mwIndicators';
import { compile } from '../engines/formula';
import type { OrderIntent, Strategy } from './backtest';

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

  // ── MotiveWave built-in strategies (docs.motivewave.com/strategies, session 8). Stop-and-reverse
  // where MotiveWave enables it; guide levels not given in the docs are the zero line (stated). ──
  'mw-psar': () => ({
    name: 'MW · Parabolic SAR (stop & reverse)',
    params: { step: 0.02, max: 0.2 },
    prepare: (d, p) => ({ sar: I.psar(d.h, d.l, p.step, p.max) }),
    onBar: (x) => {
      const i = x.i,
        sar = x.ind.sar[i];
      if (!isFinite(sar)) return null;
      if (x.position <= 0 && x.c[i] > sar) return { kind: 'target', fraction: 1 };
      if (x.position >= 0 && x.c[i] < sar) return { kind: 'target', fraction: -1 };
      return null;
    },
  }),
  'mw-vortex': () => ({
    name: 'MW · Vortex (VI+ / VI− cross)',
    params: { n: 21 },
    prepare: (d, p) => {
      const v = MW.vortex(d.h, d.l, d.c, p.n);
      return { vp: v.viPlus, vm: v.viMinus };
    },
    onBar: (x) => crossSignal(x.ind.vp, x.ind.vm, x.i, x.position),
  }),
  'mw-coppock': () => ({
    name: 'MW · Coppock (turns beyond zero)',
    params: { r1: 14, r2: 11, w: 10 },
    prepare: (d, p) => ({ k: MW.coppock(d.c, p.r1, p.r2, p.w) }),
    onBar: (x) => turnSignal(x.ind.k, x.i, x.position, 0, 0),
  }),
  'mw-elder': () => ({
    name: 'MW · Elder Ray',
    params: { n: 13 },
    prepare: (d, p) => {
      const e = MW.elderRay(d.h, d.l, p.n);
      return { ma: e.ma, bull: e.bull, bear: e.bear };
    },
    onBar: (x) => {
      const i = x.i,
        { ma, bull, bear } = x.ind;
      if (i < 1 || !isFinite(ma[i - 1])) return null;
      // buy: MA rising and bear power below zero but rising; sell: MA falling and bull power above zero but falling
      if (x.position <= 0 && ma[i] > ma[i - 1] && bear[i] < 0 && bear[i] > bear[i - 1]) return { kind: 'target', fraction: 1 };
      if (x.position >= 0 && ma[i] < ma[i - 1] && bull[i] > 0 && bull[i] < bull[i - 1]) return { kind: 'target', fraction: -1 };
      return null;
    },
  }),
  'mw-klinger': () => ({
    name: 'MW · Klinger volume oscillator',
    params: { fast: 34, slow: 55, sig: 13 },
    prepare: (d, p) => {
      const k = MW.klinger(d.h, d.l, d.c, d.v, p.fast, p.slow, p.sig);
      return { ko: k.ko, sg: k.signal };
    },
    onBar: (x) => (x.i < 60 ? null : crossSignal(x.ind.ko, x.ind.sg, x.i, x.position)),
  }),
  'mw-cog': () => ({
    name: 'MW · Center of Gravity',
    params: { n: 10, sig: 5 },
    prepare: (d, p) => {
      const g = MW.centerOfGravity(d.h, d.l, p.n, p.sig);
      return { cog: g.cog, sg: g.signal };
    },
    onBar: (x) => {
      const i = x.i,
        { cog, sg } = x.ind;
      if (i < 1 || !isFinite(sg[i - 1])) return null;
      if (x.position <= 0 && cog[i] > sg[i] && cog[i - 1] <= sg[i - 1] && cog[i] < 0) return { kind: 'target', fraction: 1 };
      if (x.position >= 0 && cog[i] < sg[i] && cog[i - 1] >= sg[i - 1] && cog[i] > 0) return { kind: 'target', fraction: -1 };
      return null;
    },
  }),
  'mw-eom': () => ({
    name: 'MW · Ease of Movement (turns beyond zero)',
    params: { n: 14 },
    prepare: (d, p) => ({ e: MW.easeOfMovement(d.h, d.l, d.v, p.n) }),
    onBar: (x) => turnSignal(x.ind.e, x.i, x.position, 0, 0),
  }),
  'mw-vidya': () => ({
    name: 'MW · VIDYA fast/slow cross',
    params: { a1: 0.2, a2: 0.04, n: 20 },
    prepare: (d, p) => ({ v1: MW.vidya(d.c, p.a1, p.n), v2: MW.vidya(d.c, p.a2, p.n) }),
    onBar: (x) => crossSignal(x.ind.v1, x.ind.v2, x.i, x.position),
  }),
  'mw-fisher': () => ({
    name: 'MW · Fisher Transform',
    params: { n: 10, lag: 1 },
    prepare: (d, p) => {
      const f = MW.fisherTransform(d.h, d.l, p.n, p.lag);
      return { f: f.fisher, sg: f.signal };
    },
    onBar: (x) => {
      const i = x.i,
        { f, sg } = x.ind;
      if (i < 1 || !isFinite(sg[i - 1])) return null;
      if (x.position <= 0 && f[i] > sg[i] && f[i - 1] <= sg[i - 1] && f[i] < 0) return { kind: 'target', fraction: 1 };
      if (x.position >= 0 && f[i] < sg[i] && f[i - 1] >= sg[i - 1] && f[i] > 0) return { kind: 'target', fraction: -1 };
      return null;
    },
  }),
  'mw-3bar-inside': () => ({
    name: 'MW · Three-bar inside bar',
    params: { slPct: 0.75 },
    onBar: (x, p) => {
      const i = x.i,
        { h, l, c } = x;
      if (i < 3) return null;
      const inside = h[i - 1] < h[i - 2] && l[i - 1] > l[i - 2];
      if (!inside) return null;
      if (x.position <= 0 && c[i] > c[i - 1] && c[i - 2] > c[i - 3]) return { kind: 'target', fraction: 1, stop: c[i] * (1 - p.slPct / 100) };
      if (x.position >= 0 && c[i] < c[i - 1] && c[i - 2] < c[i - 3]) return { kind: 'target', fraction: -1, stop: c[i] * (1 + p.slPct / 100) };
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

/** stop-and-reverse on a crossing of a over b at bar i */
function crossSignal(a: number[], b: number[], i: number, position: number): OrderIntent | null {
  if (i < 1 || !isFinite(a[i - 1]) || !isFinite(b[i - 1])) return null;
  if (position <= 0 && a[i] > b[i] && a[i - 1] <= b[i - 1]) return { kind: 'target', fraction: 1 };
  if (position >= 0 && a[i] < b[i] && a[i - 1] >= b[i - 1]) return { kind: 'target', fraction: -1 };
  return null;
}

/** buy a trough below `lo`, sell a peak above `hi` (MotiveWave "below bottom guide and rising" / "above top guide and falling") */
function turnSignal(x: number[], i: number, position: number, lo: number, hi: number): OrderIntent | null {
  if (i < 2 || !isFinite(x[i - 2])) return null;
  if (position <= 0 && x[i] < lo && x[i - 1] < x[i - 2] && x[i] > x[i - 1]) return { kind: 'target', fraction: 1 };
  if (position >= 0 && x[i] > hi && x[i - 1] > x[i - 2] && x[i] < x[i - 1]) return { kind: 'target', fraction: -1 };
  return null;
}

