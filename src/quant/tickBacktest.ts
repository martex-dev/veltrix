/**
 * Tick-level (event-driven) backtester over recorded or historical event streams.
 *
 * The SAME MarketSession ingest path used live and in replay processes every
 * event, so strategies see exactly the book / footprint / tape / flow state
 * they would have seen live. Orders execute through the PaperEngine:
 *  - with a recorded order book: market orders walk the replayed L2 book,
 *    limit orders use the queue model (displayed size ahead at placement);
 *  - trades-only data: there is no book, so market orders fill at the last
 *    trade price ± `slipTicks` (disclosed) and limits fill when price trades through.
 * Decisions take effect after `latencyMs` of EVENT time (no look-ahead: the order
 * is executed against the state at decision time + latency, never earlier).
 */
import type { Instrument, Trade } from '../core/types';
import type { RecEvent } from '../data/recorder';
import { MarketSession } from '../data/session';
import { FootprintEngine, stackedImbalances, diagonalImbalances, flowSignals, type BarSpec, type FPBar } from '../engines/footprint';
import { OrderBook } from '../engines/orderbook';
import { orderBookImbalance, type FlowEvent } from '../engines/orderflow';
import { PaperEngine } from '../paper/engine';
import { perfMetrics, type PerfMetrics } from './stats';
import { tradeStats, type BTTrade, type TradeStats } from './backtest';

export interface TickIntent {
  action: 'buy' | 'sell' | 'flat';
  /** take-profit / stop-loss distance in ticks (bracket, OCO) */
  tpTicks?: number;
  slTicks?: number;
  reason?: string;
}

export interface TickCtx {
  session: MarketSession;
  fp: FootprintEngine;
  position: number;
  barsInPosition: number;
  now: number;
  last: number;
  tick: number;
  group: number;
  hasBook: boolean;
}

export interface TickStrategy {
  name: string;
  desc: string;
  needsBook: boolean;
  params: Record<string, number>;
  onBar?: (bar: FPBar, ctx: TickCtx, p: Record<string, number>) => TickIntent | null;
  onFlow?: (e: FlowEvent, ctx: TickCtx, p: Record<string, number>) => TickIntent | null;
}

export interface TickBTConfig {
  spec: BarSpec;
  group: number;
  qty: number;
  latencyMs: number;
  takerBps: number;
  makerBps: number;
  slipTicks: number;
  startBalance: number;
  maxHoldBars: number;
  /** entry order type: market (taker) or passive limit joining the touch ± offset (maker, queue model) */
  entry: 'market' | 'limit';
  limitOffsetTicks: number;
  /** unfilled entry limits are cancelled after this long (event time) */
  limitTimeoutMs: number;
  /**
   * Trading window in event time (walk-forward). Events before `activeFrom` only warm up the
   * book, bars and detectors; decisions there are ignored. At `activeTo` the position is
   * flattened and the run stops. Equity/metrics cover the active window only.
   */
  activeFrom?: number;
  activeTo?: number;
}

export const DEFAULT_TICK_BT: TickBTConfig = { spec: { type: 'time', value: 60_000 }, group: 0, qty: 0.1, latencyMs: 50, takerBps: 5, makerBps: 2, slipTicks: 1, startBalance: 100_000, maxHoldBars: 10, entry: 'market', limitOffsetTicks: 0, limitTimeoutMs: 30_000 };

export interface TickBTResult {
  equity: { t: number; eq: number }[];
  trades: BTTrade[];
  metrics: PerfMetrics;
  stats: TickStats;
  tradeStats: TradeStats;
  assumptions: string[];
  events: number;
  bars: number;
  fills: number;
  fees: number;
}
type TickStats = { decisions: number; rejected: number; expired: number };

export const TICK_STRATEGIES: Record<string, () => TickStrategy> = {
  'stacked-imbalance': () => ({
    name: 'Stacked imbalance continuation',
    desc: 'On bar close: ≥1 stacked BUY imbalance zone and positive delta → long (mirror for short). Exit by TP/SL ticks or max hold.',
    needsBook: false,
    params: { ratio: 3, stack: 3, tp: 40, sl: 25 },
    onBar: (b, c, p) => {
      if (c.position !== 0) return null;
      const z = stackedImbalances(diagonalImbalances(b, { ratio: p.ratio, minVol: 0, zerosAsOnes: false, step: c.group }), p.stack, c.group);
      const buy = z.some((x) => x.side === 'buy'),
        sell = z.some((x) => x.side === 'sell');
      if (buy && !sell && b.delta > 0) return { action: 'buy', tpTicks: p.tp, slTicks: p.sl, reason: 'stacked buy imbalance' };
      if (sell && !buy && b.delta < 0) return { action: 'sell', tpTicks: p.tp, slTicks: p.sl, reason: 'stacked sell imbalance' };
      return null;
    },
  }),
  'absorption-fade': () => ({
    name: 'Absorption fade',
    desc: 'On bar close: heavy selling absorbed at the low (close near high) → long; mirror for short. HEURISTIC signal.',
    needsBook: false,
    params: { mult: 3, closeFrac: 0.3, tp: 30, sl: 20 },
    onBar: (b, c, p) => {
      if (c.position !== 0) return null;
      const s = flowSignals(b, { group: c.group, absorbMult: p.mult, exhaustMax: 0, closeFrac: p.closeFrac }).find((x) => x.kind === 'absorption');
      if (!s) return null;
      return s.side === 'sell' ? { action: 'buy', tpTicks: p.tp, slTicks: p.sl, reason: s.detail } : { action: 'sell', tpTicks: p.tp, slTicks: p.sl, reason: s.detail };
    },
  }),
  'sweep-obi': () => ({
    name: 'Sweep + book-imbalance momentum',
    desc: 'On an observed multi-level sweep, follow it if the distance-weighted order-book imbalance agrees. Needs a recorded book.',
    needsBook: true,
    params: { levels: 4, obi: 0.2, tp: 30, sl: 20 },
    onFlow: (e, c, p) => {
      if (c.position !== 0 || e.kind !== 'sweep' || !c.hasBook) return null;
      const lv = /swept (\d+)/.exec(e.detail);
      if (!lv || +lv[1] < p.levels) return null;
      const obi = orderBookImbalance(c.session.book, 50, 10);
      if (e.side === 'buy' && obi >= p.obi) return { action: 'buy', tpTicks: p.tp, slTicks: p.sl, reason: `buy sweep ${lv[1]} lvls, OBI ${(obi * 100).toFixed(0)}%` };
      if (e.side === 'sell' && obi <= -p.obi) return { action: 'sell', tpTicks: p.tp, slTicks: p.sl, reason: `sell sweep ${lv[1]} lvls, OBI ${(obi * 100).toFixed(0)}%` };
      return null;
    },
  }),
};

/** run asynchronously in chunks so the UI stays responsive */
export async function runTickBacktest(inst: Instrument, events: RecEvent[], strat: TickStrategy, cfgIn: Partial<TickBTConfig> = {}, params?: Record<string, number>, onProgress?: (frac: number) => void): Promise<TickBTResult> {
  const cfg = { ...DEFAULT_TICK_BT, ...cfgIn };
  const p = { ...strat.params, ...(params ?? {}) };
  const hasBook = events.some((e) => e.k === 's');
  const session = new MarketSession({ ...inst, id: `BT:${inst.symbol}` }, 'replay');
  const sym = session.id;
  const tick = inst.tickSize;
  // auto grouping like the footprint panel (≈0.01% of price)
  const firstTrade = events.find((e) => e.k === 't') as { k: 't'; d: Trade } | undefined;
  let group = cfg.group;
  if (!group) {
    const g0 = firstTrade ? Math.max(1, Math.round((firstTrade.d.price * 0.0001) / tick)) : 1;
    group = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((n) => n >= g0) ?? g0;
  }
  const fp = new FootprintEngine({ spec: cfg.spec, tick, group, maxBars: 200 });
  const paper = new PaperEngine({ takerBps: cfg.takerBps, makerBps: cfg.makerBps, startBalance: cfg.startBalance, leverage: 100, limits: { maxOrderQty: 1e9, maxPositionNotional: 1e12, maxDailyLoss: 1e12 } });
  const pending: { due: number; intent: TickIntent }[] = [];
  const entryLimits: { id: number; expires: number }[] = [];
  const stats: TickStats = { decisions: 0, rejected: 0, expired: 0 };
  const equity: { t: number; eq: number }[] = [];
  let last = NaN,
    now = 0,
    barsIn = 0,
    lastEqT = 0;
  const synthBook = () => {
    // trades-only: a synthetic book quoting last ± slipTicks with ample size (disclosed)
    const b = new OrderBook(tick);
    b.loadSnapshot({ ts: now, bids: [[last - cfg.slipTicks * tick, 1e9]], asks: [[last + cfg.slipTicks * tick, 1e9]] });
    return b;
  };
  const execBook = () => (hasBook && session.book.ready ? session.book : synthBook());
  const ctx = (): TickCtx => ({ session, fp, position: paper.positions.get(sym)?.qty ?? 0, barsInPosition: barsIn, now, last, tick, group, hasBook });
  const activeFrom = cfg.activeFrom ?? -Infinity,
    activeTo = cfg.activeTo ?? Infinity;
  const decide = (it: TickIntent | null) => {
    if (!it) return;
    if (now < activeFrom || now >= activeTo) return; // warm-up / after the window: no trading
    stats.decisions++;
    pending.push({ due: now + cfg.latencyMs, intent: it });
  };
  const execute = (it: TickIntent) => {
    const book = execBook();
    const pos = paper.positions.get(sym)?.qty ?? 0;
    if (it.action === 'flat') {
      if (pos !== 0) paper.flatten(sym, book, now);
      return;
    }
    const want = it.action === 'buy' ? cfg.qty : -cfg.qty;
    const q = want - pos;
    if (Math.abs(q) < 1e-12) return;
    paper.cancelAll(now, sym);
    const passive = cfg.entry === 'limit' && pos === 0;
    // passive entries join the touch on their own side (buy at bid, sell at ask) minus/plus the offset
    const ref = passive ? (it.action === 'buy' ? book.toPrice(book.bestBid - cfg.limitOffsetTicks) : book.toPrice(book.bestAsk + cfg.limitOffsetTicks)) : it.action === 'buy' ? book.toPrice(book.bestAsk) : book.toPrice(book.bestBid);
    const bracket = it.tpTicks || it.slTicks ? { tp: it.tpTicks ? +(ref + (it.action === 'buy' ? 1 : -1) * it.tpTicks * tick).toFixed(10) : undefined, sl: it.slTicks ? +(ref - (it.action === 'buy' ? 1 : -1) * it.slTicks * tick).toFixed(10) : undefined } : undefined;
    const o = passive
      ? paper.place({ symbol: sym, side: q > 0 ? 'buy' : 'sell', type: 'limit', price: ref, qty: Math.abs(q), reduceOnly: false, postOnly: true, tif: 'GTC', bracket }, book, now)
      : paper.place({ symbol: sym, side: q > 0 ? 'buy' : 'sell', type: 'market', qty: Math.abs(q), reduceOnly: false, postOnly: false, tif: 'IOC', bracket }, book, now);
    if (o.status === 'rejected') stats.rejected++;
    if (passive && o.status === 'working') entryLimits.push({ id: o.id, expires: now + cfg.limitTimeoutMs });
    barsIn = 0;
  };
  session.flow.onEvent((e) => strat.onFlow && decide(strat.onFlow(e, ctx(), p)));

  const CHUNK = 20_000;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    now = e.d.ts;
    if (now >= activeTo) break; // end of the trading window (position flattened below)
    // orders decided earlier become effective once their latency has elapsed
    while (pending.length && pending[0].due <= now) execute(pending.shift()!.intent);
    // expire unfilled passive entries
    while (entryLimits.length && entryLimits[0].expires <= now) {
      const l = entryLimits.shift()!;
      const o = paper.orders.find((x) => x.id === l.id);
      if (o && (o.status === 'working' || o.status === 'partial')) {
        paper.cancel(o.id, now, 'entry timeout');
        stats.expired++;
      }
    }
    session.ingest(e);
    if (e.k === 't') {
      last = e.d.price;
      paper.onTrade(sym, now, e.d.price, e.d.size, e.d.side, hasBook ? session.book : synthBook());
      const started = fp.onTrade(e.d.ts, e.d.price, e.d.size, e.d.side === 'buy' ? 1 : -1);
      if (started && fp.bars.length >= 2) {
        const closed = fp.bars[fp.bars.length - 2];
        closed.closed = true;
        if ((paper.positions.get(sym)?.qty ?? 0) !== 0) {
          barsIn++;
          if (barsIn >= cfg.maxHoldBars) decide({ action: 'flat', reason: 'max hold' });
        }
        if (strat.onBar) decide(strat.onBar(closed, ctx(), p));
      }
      if (now >= activeFrom && now - lastEqT >= 10_000) {
        lastEqT = now;
        equity.push({ t: now, eq: paper.equity({ [sym]: last }) });
      }
    }
    if (i % CHUNK === CHUNK - 1) {
      onProgress?.(i / events.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  if ((paper.positions.get(sym)?.qty ?? 0) !== 0 && isFinite(last)) paper.flatten(sym, execBook(), now);
  equity.push({ t: now, eq: paper.equity({ [sym]: last }) });
  onProgress?.(1);

  // round trips from fills: a trade closes whenever position returns to zero or flips
  const trades: BTTrade[] = [];
  let pos = 0,
    entryPx = 0,
    entryT = 0,
    fees = 0,
    realized = 0,
    qtyIn = 0;
  for (const f of paper.fills) {
    const signed = f.side === 'buy' ? f.qty : -f.qty;
    if (pos === 0) {
      entryPx = f.price;
      entryT = f.ts;
      fees = 0;
      realized = 0;
      qtyIn = f.qty;
    }
    fees += f.fee;
    realized += f.realized;
    const prev = pos;
    pos = +(pos + signed).toFixed(12);
    const closed = prev !== 0 && (pos === 0 || Math.sign(pos) !== Math.sign(prev));
    if (closed) {
      trades.push({ entryT, exitT: f.ts, side: prev > 0 ? 1 : -1, qty: qtyIn, entry: entryPx, exit: f.price, pnl: realized - fees, fees, funding: 0, ret: (realized - fees) / (qtyIn * entryPx), bars: 0, reason: '' });
      if (pos !== 0) {
        // flipped: the remainder opens a new trade at this fill
        entryPx = f.price;
        entryT = f.ts;
        fees = 0;
        realized = 0;
        qtyIn = Math.abs(pos);
      }
    }
  }
  const totalFees = paper.fills.reduce((a, f) => a + f.fee, 0);
  const eqs = equity.map((x) => x.eq);
  const assumptions = [
    `Event-driven replay of ${events.length.toLocaleString()} events through the live ingest path (deterministic).`,
    hasBook ? 'Order book recorded: market orders walk the replayed L2 book; brackets use the paper queue model.' : `Trades only (no order-book history): market orders fill at last trade ± ${cfg.slipTicks} tick(s); limit/stop children fill when price trades through.`,
    `Decision latency ${cfg.latencyMs} ms of event time between signal and execution (no look-ahead).`,
    `Fees: taker ${cfg.takerBps} bps / maker ${cfg.makerBps} bps. No funding over intraday horizons.`,
    cfg.entry === 'limit' ? `Entries: post-only limits at the touch ${cfg.limitOffsetTicks ? `± ${cfg.limitOffsetTicks} tick(s)` : ''}, queued behind displayed size (queue model); unfilled after ${cfg.limitTimeoutMs / 1000} s → cancelled. Exits remain bracket/market.` : 'Entries: market orders (taker).',
    `Signals evaluated on CLOSED footprint bars (${cfg.spec.type} ${cfg.spec.value}, ${group} ticks per row) and on flow events as they occur.`,
    `Fixed size ${cfg.qty} ${inst.base}; max hold ${cfg.maxHoldBars} bars; TP/SL measured in ticks from the touch at decision time.`,
    'Results from a short recording are statistically weak — use them to validate logic, not to estimate an edge.',
  ];
  return { equity, trades, metrics: perfMetrics(eqs.length > 1 ? eqs : [cfg.startBalance, cfg.startBalance], 365 * 24 * 360), stats, tradeStats: tradeStats(trades), assumptions, events: events.length, bars: fp.bars.length, fills: paper.fills.length, fees: totalFees };
}

export interface SweepCell {
  params: Record<string, number>;
  ret: number;
  trades: number;
  pf: number;
  expectancy: number;
}

/**
 * Grid sweep of two strategy parameters over the SAME event stream (each run
 * is an independent deterministic replay). Intended for robustness inspection:
 * look for broad plateaus, not the single best cell.
 */
export async function tickSweep(inst: Instrument, events: RecEvent[], strat: () => TickStrategy, cfg: Partial<TickBTConfig>, base: Record<string, number>, axes: { key: string; values: number[] }[], onProgress?: (done: number, total: number) => void): Promise<SweepCell[]> {
  const [a, b] = axes;
  const combos: Record<string, number>[] = [];
  for (const va of a.values) for (const vb of b ? b.values : [NaN]) combos.push(b ? { ...base, [a.key]: va, [b.key]: vb } : { ...base, [a.key]: va });
  const out: SweepCell[] = [];
  for (let i = 0; i < combos.length; i++) {
    const r = await runTickBacktest(inst, events, strat(), cfg, combos[i]);
    out.push({ params: combos[i], ret: r.metrics.totalReturn, trades: r.tradeStats.count, pf: r.tradeStats.profitFactor, expectancy: r.tradeStats.expectancy });
    onProgress?.(i + 1, combos.length);
  }
  return out;
}

/** five values around the current one: step is about 25% of the value (at least 1 for values >= 4) */
export function sweepAxis(key: string, v: number): { key: string; values: number[] } {
  const step = v >= 4 ? Math.max(1, Math.round(v * 0.25)) : v >= 1 ? 0.5 : Math.max(0.01, +(v * 0.25).toFixed(3));
  return { key, values: [-2, -1, 0, 1, 2].map((k) => +(v + k * step).toFixed(6)).filter((x) => x > 0) };
}

// ───────────────────────── walk-forward & batches ─────────────────────────

export interface WFFold {
  k: number;
  isFrom: number;
  isTo: number;
  oosFrom: number;
  oosTo: number;
  /** parameters chosen on the in-sample window */
  best: Record<string, number>;
  isRet: number;
  isTrades: number;
  oosRet: number;
  oosTrades: number;
  oosPf: number;
}

export interface WFResult {
  folds: WFFold[];
  /** compounded out-of-sample return across folds */
  oosRet: number;
  oosTrades: number;
  /** mean OOS return ÷ mean IS return per fold (walk-forward efficiency); NaN when IS ≤ 0 */
  efficiency: number;
  assumptions: string[];
}

export interface WFOptions {
  folds: number;
  /** anchored = IS grows from the start; rolling = IS is the previous segment only */
  anchored: boolean;
  objective: 'ret' | 'pf' | 'expectancy';
  /** combos with fewer IS trades are not eligible (falls back to the base parameters) */
  minTrades: number;
}

/**
 * Walk-forward on one recording: the timeline is cut into `folds + 1` equal segments.
 * For fold k, every parameter combo is run on the in-sample window, the best by `objective`
 * is then run on segment k (out of sample). Each run replays from the first event so the
 * order book and bars are warm; trading is enabled only inside the window (activeFrom/To).
 */
export async function tickWalkForward(
  inst: Instrument,
  events: RecEvent[],
  strat: () => TickStrategy,
  cfg: Partial<TickBTConfig>,
  base: Record<string, number>,
  axes: { key: string; values: number[] }[],
  o: WFOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<WFResult> {
  if (!events.length) throw new Error('no events');
  const t0 = events[0].d.ts,
    t1 = events[events.length - 1].d.ts + 1;
  const n = Math.max(2, o.folds + 1);
  const L = (t1 - t0) / n;
  const [a, b] = axes;
  const combos: Record<string, number>[] = [];
  for (const va of a?.values ?? [NaN]) for (const vb of b ? b.values : [NaN]) combos.push({ ...base, ...(a ? { [a.key]: va } : {}), ...(b ? { [b.key]: vb } : {}) });
  const total = (n - 1) * (combos.length + 1);
  let done = 0;
  const upTo = (to: number) => {
    let k = events.length;
    while (k > 0 && events[k - 1].d.ts >= to) k--;
    return events.slice(0, k);
  };
  const score = (r: TickBTResult) => (o.objective === 'pf' ? (isFinite(r.tradeStats.profitFactor) ? r.tradeStats.profitFactor : 1e6) : o.objective === 'expectancy' ? r.tradeStats.expectancy : r.metrics.totalReturn);
  const folds: WFFold[] = [];
  for (let k = 1; k < n; k++) {
    const isFrom = o.anchored ? t0 : t0 + (k - 1) * L,
      isTo = t0 + k * L,
      oosFrom = isTo,
      oosTo = k === n - 1 ? t1 : t0 + (k + 1) * L;
    const isEvents = upTo(isTo);
    let best = base,
      bestScore = -Infinity,
      bestRet = NaN,
      bestTrades = 0;
    for (const c of combos) {
      const r = await runTickBacktest(inst, isEvents, strat(), { ...cfg, activeFrom: isFrom, activeTo: isTo }, c);
      onProgress?.(++done, total);
      if (r.tradeStats.count < o.minTrades) continue;
      const sc = score(r);
      if (sc > bestScore) (bestScore = sc), (best = c), (bestRet = r.metrics.totalReturn), (bestTrades = r.tradeStats.count);
    }
    const oos = await runTickBacktest(inst, upTo(oosTo), strat(), { ...cfg, activeFrom: oosFrom, activeTo: oosTo }, best);
    onProgress?.(++done, total);
    folds.push({ k, isFrom, isTo, oosFrom, oosTo, best, isRet: bestRet, isTrades: bestTrades, oosRet: oos.metrics.totalReturn, oosTrades: oos.tradeStats.count, oosPf: oos.tradeStats.profitFactor });
  }
  const oosRet = folds.reduce((acc, f) => acc * (1 + (isFinite(f.oosRet) ? f.oosRet : 0)), 1) - 1;
  const okIs = folds.filter((f) => isFinite(f.isRet));
  const meanIs = okIs.reduce((s, f) => s + f.isRet / ((f.isTo - f.isFrom) / L), 0) / Math.max(1, okIs.length);
  const meanOos = folds.reduce((s, f) => s + (isFinite(f.oosRet) ? f.oosRet : 0), 0) / Math.max(1, folds.length);
  return {
    folds,
    oosRet,
    oosTrades: folds.reduce((s, f) => s + f.oosTrades, 0),
    efficiency: meanIs > 0 ? meanOos / meanIs : NaN,
    assumptions: [
      `${o.folds} folds, ${o.anchored ? 'anchored' : 'rolling'} in-sample windows; ${combos.length} parameter combos per fold, objective = ${o.objective}, min ${o.minTrades} IS trades (else base parameters).`,
      'Every run replays from the first event (book and bars warm), trading only inside its window; positions are flattened at the window end.',
      'Efficiency compares per-segment-length returns (IS normalised to one segment for anchored windows).',
      'Few trades per fold make these numbers noisy; treat as a robustness check, not an estimate of edge.',
    ],
  };
}

export interface BatchRow {
  label: string;
  events: number;
  ret: number;
  trades: number;
  pf: number;
  maxDD: number;
  error?: string;
}

/** run one configuration across several event sets (e.g. all recordings of an instrument) */
export async function tickBatch(
  sets: { label: string; inst: Instrument; events: () => Promise<RecEvent[]> }[],
  strat: () => TickStrategy,
  cfg: Partial<TickBTConfig>,
  params: Record<string, number>,
  onProgress?: (done: number, total: number) => void,
): Promise<{ rows: BatchRow[]; total: { ret: number; trades: number; winners: number } }> {
  const rows: BatchRow[] = [];
  for (let i = 0; i < sets.length; i++) {
    const s = sets[i];
    try {
      const ev = await s.events();
      const r = await runTickBacktest(s.inst, ev, strat(), cfg, params);
      rows.push({ label: s.label, events: ev.length, ret: r.metrics.totalReturn, trades: r.tradeStats.count, pf: r.tradeStats.profitFactor, maxDD: r.metrics.maxDD });
    } catch (e) {
      rows.push({ label: s.label, events: 0, ret: NaN, trades: 0, pf: NaN, maxDD: NaN, error: String((e as Error)?.message ?? e) });
    }
    onProgress?.(i + 1, sets.length);
  }
  const ok = rows.filter((r) => isFinite(r.ret));
  return { rows, total: { ret: ok.reduce((a, r) => a * (1 + r.ret), 1) - 1, trades: ok.reduce((a, r) => a + r.trades, 0), winners: ok.filter((r) => r.ret > 0).length } };
}
