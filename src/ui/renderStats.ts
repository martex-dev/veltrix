/**
 * Render cost per panel (Sierra Chart-style performance statistics): every canvas draw made
 * through `useRaf` is timed and attributed to the panel it runs in, so Data Diagnostics can show
 * draws per second and milliseconds of main-thread time per second for each panel.
 * Totals are cumulative; each reader diffs its own snapshots (`RenderMeter`), so readers do not
 * disturb each other. Exposed as `window.__veltrixRender` for the render-cost script.
 */
import { createContext } from 'react';

/** label of the panel a component renders in (provided by the layout's PanelHost) */
export const PanelCtx = createContext<string>('');

export interface RenderTotal {
  draws: number;
  ms: number;
}
const totals = new Map<string, RenderTotal>();

export function recordDraw(panel: string, ms: number) {
  const k = panel || '(outside a panel)';
  let a = totals.get(k);
  if (!a) totals.set(k, (a = { draws: 0, ms: 0 }));
  a.draws++;
  a.ms += ms;
}

export function renderTotals(): Record<string, RenderTotal> {
  const o: Record<string, RenderTotal> = {};
  for (const [k, v] of totals) o[k] = { ...v };
  return o;
}

export interface RenderRate {
  panel: string;
  drawsPerSec: number;
  msPerSec: number;
  avgMs: number;
}

/** rates between two snapshots of `renderTotals()` taken `secs` apart; idle panels omitted */
export function renderRates(prev: Record<string, RenderTotal>, cur: Record<string, RenderTotal>, secs: number): RenderRate[] {
  const out: RenderRate[] = [];
  for (const [panel, c] of Object.entries(cur)) {
    const p = prev[panel] ?? { draws: 0, ms: 0 };
    const d = c.draws - p.draws;
    if (d > 0 && secs > 0) out.push({ panel, drawsPerSec: d / secs, msPerSec: (c.ms - p.ms) / secs, avgMs: (c.ms - p.ms) / d });
  }
  return out.sort((x, y) => y.msPerSec - x.msPerSec);
}

/** a reader that reports rates since its previous `read()` (keeps the last result for ≥ `minMs`) */
export class RenderMeter {
  private prev = renderTotals();
  private at = performance.now();
  private last: RenderRate[] = [];
  constructor(private minMs = 900) {}
  read(): RenderRate[] {
    const now = performance.now();
    if (now - this.at < this.minMs) return this.last;
    const cur = renderTotals();
    this.last = renderRates(this.prev, cur, (now - this.at) / 1000);
    this.prev = cur;
    this.at = now;
    return this.last;
  }
}

if (typeof window !== 'undefined') (window as any).__veltrixRender = renderTotals;

/** most of the main thread one panel's data-driven redraws may use */
export const DRAW_SHARE = 0.15;
/** ms between redraws of a panel: its frame rate, or slower if its draws are expensive */
export const drawGap = (fps: number, drawMs: number) => Math.max(1000 / fps, drawMs / DRAW_SHARE);
