/**
 * Saved backtest runs (Backtest Lab › Runs). JSON has no Infinity or NaN: a run without a losing
 * trade has an infinite profit factor, which plain JSON turns into null and then breaks the table.
 */
import type { BTConfig, BTResult } from './backtest';

export interface SavedRun {
  id: string;
  name: string;
  ts: number;
  symbol: string;
  interval: string;
  strategy: string;
  params: Record<string, number>;
  cfg: Partial<BTConfig>;
  metrics: BTResult['metrics'];
  stats: BTResult['tradeStats'];
  /** what "load" needs; absent in runs saved by older versions */
  setup?: { strat: string; bars: number; useFunding: boolean; formulas?: Record<string, string> };
}

const TAG = '__num:';

export function packRuns(runs: SavedRun[]): string {
  return JSON.stringify(runs, (_, v) => (typeof v === 'number' && !Number.isFinite(v) ? TAG + v : v));
}

export function unpackRuns(text: string | null): SavedRun[] {
  let a: unknown;
  try {
    a = JSON.parse(text ?? '[]', (_, v) => (typeof v === 'string' && v.startsWith(TAG) ? Number(v.slice(TAG.length)) : v));
  } catch {
    return [];
  }
  if (!Array.isArray(a)) return [];
  // older files hold null where the number was not finite: unknown
  const fix = (o: any) => {
    for (const k of Object.keys(o)) if (o[k] === null) o[k] = NaN;
    return o;
  };
  return a.filter((r) => r && typeof r.name === 'string' && r.metrics && typeof r.metrics === 'object' && r.stats && typeof r.stats === 'object').map((r) => ({ ...r, params: r.params ?? {}, metrics: fix(r.metrics), stats: fix(r.stats) }));
}

/** "<strategy> v<n>", one above the highest version so far (deleting a run never reuses a number below it) */
export function nextRunName(runs: SavedRun[], strategy: string): string {
  let n = 0;
  for (const r of runs) if (r.strategy === strategy) n = Math.max(n, Number(/ v(\d+)$/.exec(r.name)?.[1] ?? 0));
  return `${strategy} v${n + 1}`;
}
