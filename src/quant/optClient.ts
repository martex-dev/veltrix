/** Promise wrapper around the optimisation worker, with a main-thread fallback. */
import type { OptRequest } from './optWorker';
import { STRATEGIES, formulaStrategy } from './strategies';
import { optimize, geneticOptimize, walkForward } from './optimize';

let worker: Worker | null = null;
let seq = 1;
const waiting = new Map<number, { res: (v: any) => void; rej: (e: any) => void }>();

function getWorker(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./optWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      e.data.ok ? w.res(e.data.out) : w.rej(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.rej(new Error(e.message || 'worker error'));
      waiting.clear();
      worker = null;
    };
    return worker;
  } catch {
    return null;
  }
}

export function runOptimisation(req: Omit<OptRequest, 'id'>): Promise<any> {
  const w = getWorker();
  if (!w) {
    // fallback: same code on the main thread
    const mk = () => (req.strat === 'formula' ? formulaStrategy(req.formulas!.le, req.formulas!.lx, req.formulas!.se, req.formulas!.sx) : STRATEGIES[req.strat]());
    if (req.kind === 'wf') return Promise.resolve(walkForward(req.candles, mk, req.ranges, req.cfg, req.obj, req.isBars!, req.oosBars!));
    return Promise.resolve(req.kind === 'grid' ? optimize(req.candles, mk, req.ranges, req.cfg, req.obj, 400) : geneticOptimize(req.candles, mk, req.ranges, req.cfg, req.obj, { pop: 24, gens: 8, seed: 11, mutation: 0.25 }));
  }
  const id = seq++;
  return new Promise((res, rej) => {
    waiting.set(id, { res, rej });
    w.postMessage({ ...req, id });
  });
}
