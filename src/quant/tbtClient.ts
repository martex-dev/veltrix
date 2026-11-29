/**
 * Promise wrapper around the tick-backtest worker (tbtWorker.ts).
 * - progress messages are forwarded to the caller
 * - `cancelTickJobs()` terminates the worker (the only way to stop a long replay) and
 *   rejects pending jobs; the next request starts a fresh worker
 * - falls back to running the same code on the main thread when workers are unavailable
 */
import type { TbtMessage, TbtRequest } from './tbtWorker';

let worker: Worker | null = null;
let seq = 1;
const waiting = new Map<number, { res: (v: { out: any; note?: string }) => void; rej: (e: any) => void; progress?: (m: string) => void }>();

function getWorker(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./tbtWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<TbtMessage>) => {
      const m = e.data;
      const w = waiting.get(m.id);
      if (!w) return;
      if ('progress' in m) return w.progress?.(m.progress);
      waiting.delete(m.id);
      if (m.ok) w.res({ out: m.out, note: m.note });
      else w.rej(new Error(m.error));
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.rej(new Error(e.message || 'tick-backtest worker error'));
      waiting.clear();
      worker?.terminate();
      worker = null;
    };
    return worker;
  } catch {
    return null;
  }
}

/** true while the worker path is in use (false = main-thread fallback) */
export let tickWorkerActive = true;

export async function runTickJob(req: Omit<TbtRequest, 'id'>, progress?: (m: string) => void): Promise<{ out: any; note?: string }> {
  const w = getWorker();
  if (!w) {
    tickWorkerActive = false;
    const { handle } = await import('./tbtWorker');
    return handle({ ...req, id: 0 }, progress ?? (() => {}));
  }
  const id = seq++;
  return new Promise((res, rej) => {
    waiting.set(id, { res, rej, progress });
    w.postMessage({ ...req, id });
  });
}

export function cancelTickJobs() {
  if (!worker) return;
  worker.terminate();
  worker = null;
  for (const w of waiting.values()) w.rej(new Error('cancelled'));
  waiting.clear();
}
