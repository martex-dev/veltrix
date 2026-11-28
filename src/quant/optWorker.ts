/// <reference lib="webworker" />
/**
 * Optimisation worker: runs grid / genetic optimisation and walk-forward off
 * the UI thread. Strategies are reconstructed inside the worker from their id
 * (or VFL formulas), because functions cannot cross the worker boundary.
 */
import { STRATEGIES, formulaStrategy } from './strategies';
import { optimize, geneticOptimize, walkForward, type ParamRange, type Objective } from './optimize';
import type { BTConfig } from './backtest';
import type { Candle } from '../core/types';

export interface OptRequest {
  id: number;
  kind: 'grid' | 'genetic' | 'wf';
  candles: Candle[];
  strat: string;
  formulas?: { le: string; lx: string; se: string; sx: string };
  ranges: ParamRange[];
  cfg: Partial<BTConfig>;
  obj: Objective;
  isBars?: number;
  oosBars?: number;
}

self.onmessage = (e: MessageEvent<OptRequest>) => {
  const r = e.data;
  try {
    const mk = () => (r.strat === 'formula' ? formulaStrategy(r.formulas!.le, r.formulas!.lx, r.formulas!.se, r.formulas!.sx) : STRATEGIES[r.strat]());
    let out: any;
    if (r.kind === 'grid' || r.kind === 'genetic') {
      const rows = r.kind === 'grid' ? optimize(r.candles, mk, r.ranges, r.cfg, r.obj, 400) : geneticOptimize(r.candles, mk, r.ranges, r.cfg, r.obj, { pop: 24, gens: 8, seed: 11, mutation: 0.25 });
      // keep the payload small: parameters, score and summary metrics only
      out = rows.map((x) => ({ params: x.params, score: x.score, result: { metrics: x.result.metrics, tradeStats: x.result.tradeStats } }));
    } else out = walkForward(r.candles, mk, r.ranges, r.cfg, r.obj, r.isBars!, r.oosBars!);
    (self as any).postMessage({ id: r.id, ok: true, out });
  } catch (err: any) {
    (self as any).postMessage({ id: r.id, ok: false, error: String(err?.message ?? err) });
  }
};
