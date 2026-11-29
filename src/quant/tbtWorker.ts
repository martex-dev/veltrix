/// <reference lib="webworker" />
/**
 * Tick-backtest worker: single runs, sweeps, walk-forward and batches off the UI thread.
 *
 * The worker loads the events itself (IndexedDB recordings or Binance REST trades) and keeps
 * the last event set cached, so millions of events never cross the thread boundary — only
 * the request descriptor goes in and plain result objects come out. Strategies are rebuilt
 * from their id (functions cannot be posted).
 */
import { runTickBacktest, tickSweep, tickWalkForward, tickBatch, TICK_STRATEGIES, type TickBTConfig, type WFOptions } from './tickBacktest';
import { loadEvents, listSessions, type RecEvent } from '../data/recorder';
import { historicalTrades } from '../data/replay';
import { getInstrument } from '../data/instruments';
import type { Instrument } from '../core/types';

export type TbtSource = { kind: 'recording'; id: string } | { kind: 'history'; symbol: string; t0: number; t1: number };

export interface TbtRequest {
  id: number;
  kind: 'run' | 'sweep' | 'wf' | 'batch';
  source: TbtSource;
  strat: string;
  cfg: Partial<TickBTConfig>;
  params: Record<string, number>;
  axes?: { key: string; values: number[] }[];
  wf?: WFOptions;
  /** batch: run on every recording of this instrument */
  instrument?: string;
}

export type TbtMessage = { id: number; progress: string } | { id: number; ok: true; out: any; note?: string } | { id: number; ok: false; error: string };

let cache: { key: string; inst: Instrument; events: RecEvent[] } | null = null;
const srcKey = (s: TbtSource) => (s.kind === 'recording' ? `rec:${s.id}` : `hist:${s.symbol}:${s.t0}:${s.t1}`);

async function load(src: TbtSource, progress: (m: string) => void) {
  const key = srcKey(src);
  if (cache?.key === key) return cache;
  cache = null; // release the previous set before loading the next
  let inst: Instrument, events: RecEvent[];
  if (src.kind === 'recording') {
    const meta = (await listSessions()).find((r) => r.id === src.id);
    if (!meta) throw new Error('recording not found');
    progress('loading recording…');
    inst = await getInstrument(meta.instrument);
    events = await loadEvents(meta.id);
  } else {
    inst = await getInstrument(src.symbol);
    events = (await historicalTrades(src.symbol, src.t0, src.t1, 2_000_000, (n) => progress(`downloading trades… ${n.toLocaleString()}`))).map((d) => ({ k: 't' as const, d }));
  }
  cache = { key, inst, events };
  return cache;
}

export async function handle(r: TbtRequest, progress: (m: string) => void): Promise<{ out: any; note?: string }> {
  const f = TICK_STRATEGIES[r.strat];
  if (!f) throw new Error(`unknown strategy ${r.strat}`);
  const mk = () => f();
  if (r.kind === 'batch') {
    const recs = (await listSessions()).filter((x) => x.instrument === r.instrument);
    if (!recs.length) throw new Error(`no recordings of ${r.instrument}`);
    const inst = await getInstrument(r.instrument!);
    const out = await tickBatch(
      recs.map((m) => ({ label: `${new Date(m.start).toLocaleString()} · ${m.events.toLocaleString()} ev`, inst, events: () => loadEvents(m.id) })),
      mk,
      r.cfg,
      r.params,
      (d, t) => progress(`batch ${d}/${t}…`),
    );
    return { out };
  }
  const { inst, events } = await load(r.source, progress);
  const note = mk().needsBook && !events.some((e) => e.k === 's') ? 'note: this strategy needs a recorded order book — running without book signals' : undefined;
  if (r.kind === 'run') return { out: await runTickBacktest(inst, events, mk(), r.cfg, r.params, (f) => progress(`replaying… ${(f * 100).toFixed(0)}%`)), note };
  if (r.kind === 'sweep') return { out: await tickSweep(inst, events, mk, r.cfg, r.params, r.axes ?? [], (d, t) => progress(`sweeping ${d}/${t}…`)), note };
  return { out: await tickWalkForward(inst, events, mk, r.cfg, r.params, r.axes ?? [], r.wf!, (d, t) => progress(`walk-forward ${d}/${t}…`)), note };
}

// only wire the message handler when actually running as a worker
declare const WorkerGlobalScope: any;
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async (e: MessageEvent<TbtRequest>) => {
    const r = e.data;
    try {
      const { out, note } = await handle(r, (m) => (self as any).postMessage({ id: r.id, progress: m } satisfies TbtMessage));
      (self as any).postMessage({ id: r.id, ok: true, out, note } satisfies TbtMessage);
    } catch (err: any) {
      (self as any).postMessage({ id: r.id, ok: false, error: String(err?.message ?? err) } satisfies TbtMessage);
    }
  };
}
