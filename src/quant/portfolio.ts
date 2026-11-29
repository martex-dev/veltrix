/**
 * Portfolio-level (multi-asset) bar backtest.
 *
 * The same strategy runs independently on every asset with its own capital sleeve
 * (weights normalised to 1; equal weight by default). Sleeves are combined on the union
 * of bar timestamps; a sleeve that has no bar at a time carries its last equity forward
 * (before its first bar it holds its starting capital in cash). Optional periodic
 * rebalancing resets sleeves to target weights — the rebalanced capital simply rescales
 * each sleeve's subsequent returns (no extra fees modelled for the transfer; disclosed).
 *
 * Reported: combined equity & metrics, per-sleeve metrics and contribution to P&L,
 * correlation matrix of sleeve returns, and an equal-weight buy-and-hold benchmark.
 */
import type { Candle } from '../core/types';
import { runBacktest, type BTConfig, type BTResult, type Strategy } from './backtest';
import { correlationMatrix, perfMetrics, type PerfMetrics } from './stats';

export interface PortfolioLeg {
  id: string;
  candles: Candle[];
  weight?: number;
}

export interface PortfolioResult {
  t: number[];
  equity: number[];
  metrics: PerfMetrics;
  benchmark: { equity: number[]; metrics: PerfMetrics };
  legs: { id: string; weight: number; result: BTResult; pnl: number; contribution: number }[];
  correlation: { ids: string[]; matrix: number[][] };
  rebalances: number;
  assumptions: string[];
}

/** forward-filled value of a series at time t (index pointer advanced by the caller) */
function sampler(t: number[], v: number[], before: number) {
  let k = -1;
  return (at: number) => {
    while (k + 1 < t.length && t[k + 1] <= at) k++;
    return k < 0 ? before : v[k];
  };
}

export function portfolioBacktest(legs: PortfolioLeg[], strat: () => Strategy, cfgIn: Partial<BTConfig> = {}, params?: Record<string, number>, rebalanceMs = 0): PortfolioResult {
  if (!legs.length) throw new Error('no assets');
  const capital = cfgIn.initialCapital ?? 100_000;
  const wsum = legs.reduce((a, l) => a + (l.weight ?? 1), 0);
  const weights = legs.map((l) => (l.weight ?? 1) / wsum);
  const results = legs.map((l, i) => runBacktest(l.candles, strat(), { ...cfgIn, initialCapital: capital * weights[i] }, params));

  // union timeline
  const ts = [...new Set(results.flatMap((r) => r.t))].sort((a, b) => a - b);
  const legEq = results.map((r, i) => sampler(r.t, r.equity, capital * weights[i]));
  const legBench = results.map((r, i) => sampler(r.t, r.benchmark.equity, capital * weights[i]));
  // per-sleeve growth factors so rebalancing can rescale them
  const scale = weights.map(() => 1);
  const lastRaw = weights.map((w) => capital * w);
  // P&L attribution: only return-driven changes count (rebalancing transfers move capital, not profit)
  const pnlAcc = weights.map(() => 0);
  const equity: number[] = [];
  const bench: number[] = [];
  const sleeveSeries: number[][] = legs.map(() => []);
  let rebalances = 0;
  let nextReb = rebalanceMs > 0 && ts.length ? ts[0] + rebalanceMs : Infinity;
  for (const t of ts) {
    const raw = legEq.map((f) => f(t));
    let tot = 0;
    for (let i = 0; i < legs.length; i++) {
      const v = raw[i] * scale[i];
      pnlAcc[i] += (raw[i] - lastRaw[i]) * scale[i];
      sleeveSeries[i].push(v);
      tot += v;
      lastRaw[i] = raw[i];
    }
    equity.push(tot);
    bench.push(legBench.reduce((a, f) => a + f(t), 0));
    if (t >= nextReb) {
      // reset each sleeve to its target weight of the current total
      for (let i = 0; i < legs.length; i++) if (lastRaw[i] > 0) scale[i] = (tot * weights[i]) / lastRaw[i];
      rebalances++;
      while (nextReb <= t) nextReb += rebalanceMs;
    }
  }
  const ppy = cfgIn.periodsPerYear ?? 365;
  const rets = sleeveSeries.map((s) => s.slice(1).map((v, k) => (s[k] > 0 ? v / s[k] - 1 : 0)));
  const totalPnl = equity.length ? equity[equity.length - 1] - capital : 0;
  return {
    t: ts,
    equity,
    metrics: perfMetrics(equity.length > 1 ? equity : [capital, capital], ppy),
    benchmark: { equity: bench, metrics: perfMetrics(bench.length > 1 ? bench : [capital, capital], ppy) },
    legs: legs.map((l, i) => {
      const pnl = pnlAcc[i];
      return { id: l.id, weight: weights[i], result: results[i], pnl, contribution: totalPnl ? pnl / totalPnl : 0 };
    }),
    correlation: { ids: legs.map((l) => l.id), matrix: correlationMatrix(rets) },
    rebalances,
    assumptions: [
      `${legs.length} sleeves, weights ${weights.map((w) => (w * 100).toFixed(0) + '%').join(' / ')} of ${capital.toLocaleString()}; each sleeve runs the strategy independently with the single-asset backtester's fills, fees and funding.`,
      'Sleeves are combined on the union of bar times; a sleeve without a bar carries its last equity forward (cash before its first bar).',
      rebalanceMs > 0 ? `Rebalanced to target weights every ${(rebalanceMs / 86_400_000).toFixed(rebalanceMs % 86_400_000 ? 2 : 0)} day(s) (${rebalances}×); transfers between sleeves are free (no fees or slippage modelled for rebalancing).` : 'No rebalancing: sleeve weights drift with performance.',
      'Correlation matrix uses per-bar sleeve returns on the common timeline (forward-filled bars count as 0 return).',
      'Benchmark: the same weights in buy-and-hold of each asset.',
    ],
  };
}

export interface PortfolioOptRow {
  params: Record<string, number>;
  sharpe: number;
  ret: number;
  maxDD: number;
  trades: number;
}

/**
 * Grid optimisation of strategy parameters at the PORTFOLIO level: every combination of `axes`
 * is run on all sleeves and ranked by portfolio Sharpe (ties: return). In-sample only — the
 * result is a description of the past, not a forecast (shown with that warning in the UI).
 */
export function optimisePortfolio(legs: PortfolioLeg[], strat: () => Strategy, cfg: Partial<BTConfig>, base: Record<string, number>, axes: { key: string; values: number[] }[], rebalanceMs = 0): PortfolioOptRow[] {
  const combos: Record<string, number>[] = [{ ...base }];
  for (const ax of axes) {
    const next: Record<string, number>[] = [];
    for (const c of combos) for (const v of ax.values) next.push({ ...c, [ax.key]: v });
    combos.splice(0, combos.length, ...next);
  }
  const rows = combos.map((p) => {
    const r = portfolioBacktest(legs, strat, cfg, p, rebalanceMs);
    return { params: p, sharpe: r.metrics.sharpe, ret: r.metrics.totalReturn, maxDD: r.metrics.maxDD, trades: r.legs.reduce((a, l) => a + l.result.tradeStats.count, 0) };
  });
  return rows.sort((a, b) => (isFinite(b.sharpe) ? b.sharpe : -1e9) - (isFinite(a.sharpe) ? a.sharpe : -1e9) || b.ret - a.ret);
}
