/** Parameter optimisation, walk-forward analysis and Monte Carlo robustness. */
import type { Candle } from '../core/types';
import { runBacktest, type BTConfig, type BTResult, type Strategy } from './backtest';
import { drawdowns, quantile, rng } from './stats';

export type Objective = 'sharpe' | 'sortino' | 'calmar' | 'totalReturn' | 'profitFactor';

export interface ParamRange {
  key: string;
  from: number;
  to: number;
  step: number;
}

export function gridValues(ranges: ParamRange[]): Record<string, number>[] {
  let combos: Record<string, number>[] = [{}];
  for (const r of ranges) {
    const vals: number[] = [];
    for (let v = r.from; v <= r.to + 1e-9; v += r.step) vals.push(+v.toFixed(10));
    const next: Record<string, number>[] = [];
    for (const c of combos) for (const v of vals) next.push({ ...c, [r.key]: v });
    combos = next;
  }
  return combos;
}

export function score(r: BTResult, obj: Objective): number {
  if (obj === 'profitFactor') return isFinite(r.tradeStats.profitFactor) ? r.tradeStats.profitFactor : 0;
  const v = (r.metrics as any)[obj];
  return isFinite(v) ? v : -Infinity;
}

export interface OptRow {
  params: Record<string, number>;
  score: number;
  result: BTResult;
}

export function optimize(candles: Candle[], strat: () => Strategy, ranges: ParamRange[], cfg: Partial<BTConfig>, obj: Objective, maxCombos = 2000): OptRow[] {
  const combos = gridValues(ranges).slice(0, maxCombos);
  const rows = combos.map((p) => {
    const r = runBacktest(candles, strat(), cfg, p);
    return { params: p, score: score(r, obj), result: r };
  });
  return rows.sort((a, b) => b.score - a.score);
}

/**
 * Genetic optimiser (MotiveWave offers Exhaustive + Genetic). Deterministic via seed.
 */
export function geneticOptimize(candles: Candle[], strat: () => Strategy, ranges: ParamRange[], cfg: Partial<BTConfig>, obj: Objective, opts = { pop: 24, gens: 10, seed: 7, mutation: 0.2 }): OptRow[] {
  const rand = rng(opts.seed);
  const pick = (r: ParamRange) => {
    const n = Math.round((r.to - r.from) / r.step);
    return +(r.from + Math.round(rand() * n) * r.step).toFixed(10);
  };
  const cache = new Map<string, OptRow>();
  const evalP = (p: Record<string, number>) => {
    const k = JSON.stringify(p);
    let row = cache.get(k);
    if (!row) {
      const r = runBacktest(candles, strat(), cfg, p);
      row = { params: p, score: score(r, obj), result: r };
      cache.set(k, row);
    }
    return row;
  };
  let pop = Array.from({ length: opts.pop }, () => Object.fromEntries(ranges.map((r) => [r.key, pick(r)])));
  for (let g = 0; g < opts.gens; g++) {
    const scored = pop.map(evalP).sort((a, b) => b.score - a.score);
    const elite = scored.slice(0, Math.max(2, Math.floor(opts.pop / 4))).map((r) => r.params);
    const children: Record<string, number>[] = [...elite];
    while (children.length < opts.pop) {
      const a = elite[Math.floor(rand() * elite.length)],
        b = elite[Math.floor(rand() * elite.length)];
      const child: Record<string, number> = {};
      for (const r of ranges) child[r.key] = rand() < opts.mutation ? pick(r) : rand() < 0.5 ? a[r.key] : b[r.key];
      children.push(child);
    }
    pop = children;
  }
  return [...cache.values()].sort((a, b) => b.score - a.score);
}

export interface WFWindow {
  isFrom: number;
  isTo: number;
  oosFrom: number;
  oosTo: number;
  best: Record<string, number>;
  isScore: number;
  oosScore: number;
  oosReturn: number;
}

/**
 * Walk-forward: optimise on an in-sample window, test the best parameters on
 * the following out-of-sample window, roll forward by the OOS length. The
 * stitched OOS equity is the honest performance estimate.
 */
export function walkForward(candles: Candle[], strat: () => Strategy, ranges: ParamRange[], cfg: Partial<BTConfig>, obj: Objective, isBars: number, oosBars: number, anchored = false) {
  const windows: WFWindow[] = [];
  const stitched: number[] = [];
  let eq = cfg.initialCapital ?? 10_000;
  for (let s = 0; s + isBars + oosBars <= candles.length; s += oosBars) {
    const isStart = anchored ? 0 : s;
    const is = candles.slice(isStart, s + isBars);
    const oos = candles.slice(s + isBars, s + isBars + oosBars);
    const best = optimize(is, strat, ranges, cfg, obj, 500)[0];
    if (!best) break;
    const r = runBacktest(oos, strat(), { ...cfg, initialCapital: eq }, best.params);
    for (const e of r.equity) stitched.push(e);
    const ret = r.equity[r.equity.length - 1] / eq - 1;
    eq = r.equity[r.equity.length - 1];
    windows.push({ isFrom: is[0].t, isTo: is[is.length - 1].t, oosFrom: oos[0].t, oosTo: oos[oos.length - 1].t, best: best.params, isScore: best.score, oosScore: score(r, obj), oosReturn: ret });
  }
  const efficiency = windows.length ? windows.reduce((s, w) => s + (isFinite(w.oosScore) ? w.oosScore : 0), 0) / Math.max(1e-9, windows.reduce((s, w) => s + (isFinite(w.isScore) ? w.isScore : 0), 0)) : NaN;
  return { windows, stitched, efficiency };
}

/**
 * Monte Carlo by bootstrap resampling of trade returns (with replacement).
 * Answers: how dispersed could final equity / max drawdown be for the same edge?
 */
export function monteCarlo(r: BTResult, runs = 1000, seed = 42) {
  const rets = r.trades.map((t) => t.ret);
  const rand = rng(seed);
  const finals: number[] = [],
    dds: number[] = [];
  const paths: number[][] = [];
  if (!rets.length) return { finals, dds, paths, p5: NaN, p50: NaN, p95: NaN, ddP95: NaN, probLoss: NaN };
  const frac = 1; // each trade return applied to full equity (matches fixed-fraction sizing at 100%)
  for (let k = 0; k < runs; k++) {
    let e = 1;
    const path = [1];
    for (let j = 0; j < rets.length; j++) {
      e *= 1 + frac * rets[Math.floor(rand() * rets.length)];
      path.push(e);
    }
    finals.push(e);
    dds.push(drawdowns(path).maxDD);
    if (k < 60) paths.push(path);
  }
  return { finals, dds, paths, p5: quantile(finals, 0.05), p50: quantile(finals, 0.5), p95: quantile(finals, 0.95), ddP95: quantile(dds, 0.95), probLoss: finals.filter((f) => f < 1).length / runs };
}
