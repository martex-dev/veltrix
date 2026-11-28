/**
 * Event-driven bar backtester.
 *
 * Bias controls (enforced by construction, verified by tests):
 *  - LOOK-AHEAD: the strategy's `onBar(i)` only sees a `ctx` whose series are
 *    sliced to bars 0..i. Orders it emits are filled no earlier than bar i+1's
 *    OPEN (market) or within bar i+1's range (stop/limit).
 *  - Intrabar ambiguity: when a bar touches both stop-loss and take-profit, the
 *    stop is assumed to fill first (conservative).
 *  - Costs: taker/maker fees in bps, slippage in bps applied adversely, perp
 *    funding charged on notional every funding interval (historical rates when
 *    supplied, otherwise a constant assumption that is disclosed).
 *  - Survivorship: single-instrument by default; portfolio mode uses only the
 *    instruments supplied — disclosed in assumptions.
 */
import type { Candle } from '../core/types';
import { perfMetrics, mean, type PerfMetrics } from './stats';

export interface BTContext {
  i: number;
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  vb: number[];
  position: number; // signed base qty
  equity: number;
  cash: number;
  /** precomputed indicator series (computed on the FULL series but read only up to i — see note) */
  ind: Record<string, number[]>;
}

export type OrderIntent =
  | { kind: 'target'; fraction: number; stop?: number; take?: number } // target position as fraction of equity (−1..+1 × leverage)
  | { kind: 'flat' };

export interface Strategy {
  name: string;
  params: Record<string, number>;
  /**
   * Indicators must be CAUSAL (value at i depends only on bars <= i). All
   * built-in indicators are causal; `prepare` is called once on the full
   * series and the engine asserts causality in tests.
   */
  prepare?: (d: { o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; vb: number[]; t: number[] }, p: Record<string, number>) => Record<string, number[]>;
  onBar: (ctx: BTContext, p: Record<string, number>) => OrderIntent | null;
}

export interface BTConfig {
  initialCapital: number;
  feeTakerBps: number;
  feeMakerBps: number;
  slippageBps: number;
  /** annualised periods (for metrics) */
  periodsPerYear: number;
  leverage: number;
  /** perp funding: rate per interval, applied when holding at funding times */
  fundingRates?: { t: number; rate: number }[];
  constantFundingRate?: number; // per 8h
  fundingIntervalMs?: number;
  /** position sizing */
  sizing: 'fixed-fraction' | 'vol-target';
  volTarget?: number; // annualised, for vol-target sizing
  /** max loss per day as fraction of equity (risk limit); trading halts for the day */
  maxDailyLoss?: number;
}

export interface BTTrade {
  entryT: number;
  exitT: number;
  side: 1 | -1;
  qty: number;
  entry: number;
  exit: number;
  pnl: number;
  fees: number;
  funding: number;
  ret: number;
  bars: number;
  reason: string;
}

export interface BTResult {
  equity: number[];
  t: number[];
  trades: BTTrade[];
  metrics: PerfMetrics;
  tradeStats: TradeStats;
  benchmark: { equity: number[]; metrics: PerfMetrics };
  exposure: number;
  totalFees: number;
  totalFunding: number;
  assumptions: string[];
  config: BTConfig;
  strategy: string;
  params: Record<string, number>;
}

export interface TradeStats {
  count: number;
  winRate: number;
  profitFactor: number;
  avgWin: number;
  avgLoss: number;
  expectancy: number;
  payoff: number;
  avgBars: number;
  maxConsecLosses: number;
}

export const DEFAULT_BT: BTConfig = {
  initialCapital: 10_000,
  feeTakerBps: 5,
  feeMakerBps: 2,
  slippageBps: 2,
  periodsPerYear: 365,
  leverage: 1,
  constantFundingRate: 0.0001,
  fundingIntervalMs: 8 * 3600_000,
  sizing: 'fixed-fraction',
  volTarget: 0.4,
};

export function runBacktest(candles: Candle[], strat: Strategy, cfgIn: Partial<BTConfig> = {}, params?: Record<string, number>): BTResult {
  const cfg: BTConfig = { ...DEFAULT_BT, ...cfgIn };
  const p = { ...strat.params, ...(params ?? {}) };
  const t = candles.map((x) => x.t),
    o = candles.map((x) => x.o),
    h = candles.map((x) => x.h),
    l = candles.map((x) => x.l),
    c = candles.map((x) => x.c),
    v = candles.map((x) => x.v),
    vb = candles.map((x) => x.vb ?? NaN);
  const ind = strat.prepare ? strat.prepare({ o, h, l, c, v, vb, t }, p) : {};

  let cash = cfg.initialCapital,
    pos = 0,
    entryPx = 0,
    entryT = 0,
    entryBar = 0,
    tradeFees = 0,
    tradeFunding = 0;
  let stop: number | undefined, take: number | undefined;
  let pending: OrderIntent | null = null;
  const trades: BTTrade[] = [];
  const equity: number[] = [];
  let totalFees = 0,
    totalFunding = 0,
    barsInMarket = 0;
  let nextFunding = t.length ? Math.ceil(t[0] / (cfg.fundingIntervalMs ?? 8 * 3600_000)) * (cfg.fundingIntervalMs ?? 8 * 3600_000) : 0;
  let dayStartEq = cfg.initialCapital,
    curDay = -1,
    halted = false;
  const rets: number[] = [];
  const slip = cfg.slippageBps / 1e4,
    fee = cfg.feeTakerBps / 1e4;

  const fill = (i: number, targetQty: number, px: number, reason: string) => {
    const dq = targetQty - pos;
    if (Math.abs(dq) < 1e-12) return;
    const execPx = px * (1 + Math.sign(dq) * slip);
    const f = Math.abs(dq) * execPx * fee;
    cash -= dq * execPx + f;
    totalFees += f;
    // closing / reducing / flipping accounting
    if (pos !== 0 && Math.sign(targetQty) !== Math.sign(pos)) {
      // full close of existing position
      const closedQty = pos;
      const pnl = closedQty * (execPx - entryPx);
      const feesShare = tradeFees + f * (Math.abs(closedQty) / Math.abs(dq));
      trades.push({ entryT, exitT: t[i], side: pos > 0 ? 1 : -1, qty: Math.abs(closedQty), entry: entryPx, exit: execPx, pnl: pnl - feesShare - tradeFunding, fees: feesShare, funding: tradeFunding, ret: (pnl - feesShare - tradeFunding) / (Math.abs(closedQty) * entryPx), bars: i - entryBar, reason });
      tradeFees = 0;
      tradeFunding = 0;
      if (targetQty !== 0) {
        entryPx = execPx;
        entryT = t[i];
        entryBar = i;
        tradeFees = f * (Math.abs(targetQty) / Math.abs(dq));
      }
    } else if (pos === 0) {
      entryPx = execPx;
      entryT = t[i];
      entryBar = i;
      tradeFees = f;
    } else if (Math.abs(targetQty) > Math.abs(pos)) {
      // scale in: average price
      entryPx = (entryPx * Math.abs(pos) + execPx * Math.abs(dq)) / Math.abs(targetQty);
      tradeFees += f;
    } else {
      // partial reduce: realise proportional pnl into a trade record
      const red = -dq; // same sign as pos
      const pnl = red * (execPx - entryPx);
      trades.push({ entryT, exitT: t[i], side: pos > 0 ? 1 : -1, qty: Math.abs(red), entry: entryPx, exit: execPx, pnl: pnl - f, fees: f, funding: 0, ret: (pnl - f) / (Math.abs(red) * entryPx), bars: i - entryBar, reason: reason + ' (partial)' });
    }
    pos = targetQty;
  };

  const vol20 = (i: number) => {
    if (i < 21) return NaN;
    const r: number[] = [];
    for (let k = i - 19; k <= i; k++) r.push(Math.log(c[k] / c[k - 1]));
    const m = mean(r);
    return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / 19) * Math.sqrt(cfg.periodsPerYear);
  };

  for (let i = 0; i < candles.length; i++) {
    // 1) execute pending intent at this bar's OPEN (decided at i-1 close → no look-ahead)
    if (pending && (!halted || pending.kind === 'flat')) {
      const eq = cash + pos * o[i];
      if (pending.kind === 'flat') fill(i, 0, o[i], 'signal');
      else {
        let frac = Math.max(-1, Math.min(1, pending.fraction)) * cfg.leverage;
        if (cfg.sizing === 'vol-target') {
          const vv = vol20(i - 1);
          if (isFinite(vv) && vv > 0) frac *= Math.min(3, (cfg.volTarget ?? 0.4) / vv);
        }
        const target = (frac * eq) / o[i];
        fill(i, target, o[i], 'signal');
        stop = pending.stop;
        take = pending.take;
      }
      pending = null;
    }
    // 2) intrabar stop / take (stop first if both touched — conservative)
    if (pos !== 0) {
      const long = pos > 0;
      const hitStop = stop !== undefined && (long ? l[i] <= stop : h[i] >= stop);
      const hitTake = take !== undefined && (long ? h[i] >= take : l[i] <= take);
      if (hitStop) {
        const px = long ? Math.min(stop!, o[i]) : Math.max(stop!, o[i]); // gap-through fills at open
        fill(i, 0, px, 'stop');
        stop = take = undefined;
      } else if (hitTake) {
        const px = long ? Math.max(take!, o[i]) : Math.min(take!, o[i]);
        fill(i, 0, px, 'take-profit');
        stop = take = undefined;
      }
    }
    // 3) funding at funding timestamps crossed during this bar
    const fi = cfg.fundingIntervalMs ?? 8 * 3600_000;
    const barEnd = i + 1 < t.length ? t[i + 1] : t[i] + (t[1] - t[0] || fi);
    while (nextFunding < barEnd) {
      if (pos !== 0 && nextFunding >= t[i]) {
        const rate = fundingAt(cfg, nextFunding);
        const fcost = pos * c[i] * rate; // longs pay positive funding
        cash -= fcost;
        totalFunding += fcost;
        tradeFunding += fcost;
      }
      nextFunding += fi;
    }
    // 4) mark to market
    const eq = cash + pos * c[i];
    equity.push(eq);
    if (pos !== 0) barsInMarket++;
    rets.push(equity.length > 1 ? eq / equity[equity.length - 2] - 1 : 0);
    // daily loss limit
    const day = Math.floor(t[i] / 86400000);
    if (day !== curDay) {
      curDay = day;
      dayStartEq = eq;
      halted = false;
    }
    if (cfg.maxDailyLoss && eq / dayStartEq - 1 <= -cfg.maxDailyLoss && !halted) {
      halted = true;
      if (pos !== 0) pending = { kind: 'flat' };
    }
    // 5) strategy decides on CLOSED bar i; slices guarantee it cannot read i+1
    if (!halted && i < candles.length - 1) {
      const ctx: BTContext = {
        i,
        t: t.slice(0, i + 1),
        o: o.slice(0, i + 1),
        h: h.slice(0, i + 1),
        l: l.slice(0, i + 1),
        c: c.slice(0, i + 1),
        v: v.slice(0, i + 1),
        vb: vb.slice(0, i + 1),
        position: pos,
        equity: eq,
        cash,
        ind: sliceInd(ind, i + 1),
      };
      const intent = strat.onBar(ctx, p);
      if (intent) pending = intent;
    } else if (halted && pending?.kind !== 'flat') pending = null;
  }
  // close open position at the last close for reporting
  if (pos !== 0 && candles.length) {
    const i = candles.length - 1;
    fill(i, 0, c[i], 'end of data');
    equity[equity.length - 1] = cash;
  }

  const bench = c.map((x) => (cfg.initialCapital * x) / c[0]);
  const assumptions = [
    `Signals evaluated on bar close; market orders filled at NEXT bar open (no look-ahead).`,
    `Fees: taker ${cfg.feeTakerBps} bps per side. Slippage: ${cfg.slippageBps} bps adverse per fill.`,
    `Stops/targets checked intrabar using bar high/low; if both touched in the same bar the STOP is assumed first; gaps fill at the open.`,
    cfg.fundingRates?.length ? `Funding: historical rates (${cfg.fundingRates.length} points) applied every ${(fi(cfg) / 3600000).toFixed(0)}h on position notional.` : `Funding: constant ${((cfg.constantFundingRate ?? 0) * 100).toFixed(4)}% per ${(fi(cfg) / 3600000).toFixed(0)}h assumed (no historical funding supplied).`,
    `Sizing: ${cfg.sizing}${cfg.sizing === 'vol-target' ? ` (target ${(cfg.volTarget! * 100).toFixed(0)}% ann. vol, 20-bar realised, capped 3×)` : ''}; leverage ${cfg.leverage}×.`,
    `Fills assume unlimited liquidity at the modelled price (no partial fills, no market impact beyond slippage).`,
    `Single instrument; no survivorship adjustment needed. Results are historical simulation, not a forecast.`,
    cfg.maxDailyLoss ? `Risk limit: trading halted for the day after ${(cfg.maxDailyLoss * 100).toFixed(1)}% daily loss.` : `No daily loss limit.`,
  ];
  return {
    equity,
    t,
    trades,
    metrics: perfMetrics(equity, cfg.periodsPerYear),
    tradeStats: tradeStats(trades),
    benchmark: { equity: bench, metrics: perfMetrics(bench, cfg.periodsPerYear) },
    exposure: candles.length ? barsInMarket / candles.length : 0,
    totalFees,
    totalFunding,
    assumptions,
    config: cfg,
    strategy: strat.name,
    params: p,
  };
}

const fi = (c: BTConfig) => c.fundingIntervalMs ?? 8 * 3600_000;

function fundingAt(cfg: BTConfig, ts: number) {
  const fr = cfg.fundingRates;
  if (fr && fr.length) {
    // most recent rate at or before ts (rates are settled at the funding time)
    let lo = 0,
      hi = fr.length - 1,
      best = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (fr[m].t <= ts + 60_000) {
        best = m;
        lo = m + 1;
      } else hi = m - 1;
    }
    return best >= 0 ? fr[best].rate : 0;
  }
  return cfg.constantFundingRate ?? 0;
}

function sliceInd(ind: Record<string, number[]>, n: number) {
  const o: Record<string, number[]> = {};
  for (const k in ind) o[k] = ind[k].slice(0, n);
  return o;
}

export function tradeStats(trades: BTTrade[]): TradeStats {
  const wins = trades.filter((t) => t.pnl > 0),
    losses = trades.filter((t) => t.pnl <= 0);
  const gw = wins.reduce((s, t) => s + t.pnl, 0),
    gl = -losses.reduce((s, t) => s + t.pnl, 0);
  let streak = 0,
    maxStreak = 0;
  for (const t of trades) {
    if (t.pnl <= 0) {
      streak++;
      maxStreak = Math.max(maxStreak, streak);
    } else streak = 0;
  }
  const avgWin = wins.length ? gw / wins.length : 0,
    avgLoss = losses.length ? gl / losses.length : 0;
  const wr = trades.length ? wins.length / trades.length : 0;
  return {
    count: trades.length,
    winRate: wr,
    profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : NaN,
    avgWin,
    avgLoss,
    expectancy: trades.length ? (gw - gl) / trades.length : 0,
    payoff: avgLoss > 0 ? avgWin / avgLoss : NaN,
    avgBars: trades.length ? mean(trades.map((t) => t.bars)) : 0,
    maxConsecLosses: maxStreak,
  };
}
