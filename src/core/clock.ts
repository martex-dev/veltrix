/**
 * Timers that keep time while the window is hidden.
 *
 * Browsers slow the timers of a covered, minimised or background page to one tick per second,
 * and after five minutes to one per MINUTE. WebSocket messages still arrive, so order flow keeps
 * building, but everything driven by a timer (composite order book, tape alerts, formula alerts,
 * reconnects, keep-alive pings) would fall behind exactly when the user is looking elsewhere.
 * Timers inside a dedicated worker are not slowed, and messages from it are delivered at once.
 *
 * Where no worker can be created (tests, strict CSP) these are the ordinary timers. Drawing is
 * NOT driven from here: a hidden window should not draw.
 */

type Job = { fn: () => void; ms: number; once: boolean; last: number };

const SRC = `const t = new Map();
onmessage = (e) => {
  const { id, ms, once } = e.data;
  if (ms === undefined) { const x = t.get(id); if (x) x.once ? clearTimeout(x.h) : clearInterval(x.h); t.delete(id); return; }
  const h = once ? setTimeout(() => { t.delete(id); postMessage(id); }, ms) : setInterval(() => postMessage(id), ms);
  t.set(id, { h, once });
};`;

export interface TimerPort {
  post(m: { id: number; ms?: number; once?: boolean }): void;
}

/** the scheduling logic, separate from the worker so it can be tested */
export class WorkerClock {
  private jobs = new Map<number, Job>();
  private next = 1;
  constructor(
    private port: TimerPort,
    private now: () => number = () => Date.now(),
  ) {}

  every(fn: () => void, ms: number) {
    return this.add(fn, ms, false);
  }
  after(fn: () => void, ms: number) {
    return this.add(fn, ms, true);
  }
  private add(fn: () => void, ms: number, once: boolean) {
    const id = this.next++;
    this.jobs.set(id, { fn, ms, once, last: this.now() });
    this.port.post({ id, ms, once });
    return () => {
      if (this.jobs.delete(id)) this.port.post({ id });
    };
  }

  /** a tick arrived from the worker */
  tick(id: number) {
    const j = this.jobs.get(id);
    if (!j) return; // cancelled while the message was in flight
    if (j.once) this.jobs.delete(id);
    else {
      // after a long main-thread stall the queued ticks arrive together: run once, like setInterval
      const t = this.now();
      if (t - j.last < j.ms / 2) return;
      j.last = t;
    }
    j.fn();
  }
}

let clock: WorkerClock | null | undefined;
function get(): WorkerClock | null {
  if (clock !== undefined) return clock;
  clock = null;
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof document === 'undefined') return clock;
  try {
    const w = new Worker(URL.createObjectURL(new Blob([SRC], { type: 'text/javascript' })));
    const c = new WorkerClock({ post: (m) => w.postMessage(m) });
    w.onmessage = (e) => c.tick(e.data as number);
    clock = c;
  } catch {
    clock = null;
  }
  return clock;
}

export type Cancel = () => void;

/** repeat `fn` every `ms`, also while the window is hidden; returns a cancel function */
export function every(fn: () => void, ms: number): Cancel {
  const c = get();
  if (c) return c.every(fn, ms);
  const h = setInterval(fn, ms);
  return () => clearInterval(h);
}

/** run `fn` once after `ms`, also while the window is hidden; returns a cancel function */
export function after(fn: () => void, ms: number): Cancel {
  const c = get();
  if (c) return c.after(fn, ms);
  const h = setTimeout(fn, ms);
  return () => clearTimeout(h);
}
