/** Runs user scripts: feeds each one's worker, collects what it draws, places the simulated orders it asks for. */
import { every, type Cancel } from '../core/clock';
import type { Trade } from '../core/types';
import { klines, INTERVAL_MS } from '../data/binance';
import { isAggregate, klineSymbol } from '../data/instruments';
import { sessionHooks, sessions, type MarketSession } from '../data/session';
import type { SBar, ScriptInfo, SMark, SOrder, STrade } from '../engines/script';
import type { FromScript, ToScript } from '../engines/scriptWorker';
import { paper } from '../paper/instance';
import { notify } from '../alerts/alerts';
import { useWS } from '../workspace/store';
import { SERIES_COLORS } from './canvas/draw';

export interface Series {
  t: number[];
  v: number[];
}
export interface ScriptRun {
  symbol: string;
  status: 'starting' | 'running' | 'stopped';
  error: string;
  info: ScriptInfo;
  lines: Series[];
  price: Series;
  marks: SMark[];
  logs: { t: number; text: string }[];
  /** simulated orders allowed */
  sim: boolean;
  version: number;
  stop: (why?: string) => void;
}

const runs = new Map<string, ScriptRun>();
export const getRun = (id: string) => runs.get(id);

const CAP = 20_000;
const push = (s: Series, t: number, v: number) => {
  // points must be in time order to be drawn
  if (s.t.length && t < s.t[s.t.length - 1]) return;
  s.t.push(t);
  s.v.push(v);
  if (s.t.length > CAP) {
    s.t.splice(0, CAP / 4);
    s.v.splice(0, CAP / 4);
  }
};
export const colorOf = (run: ScriptRun, i: number) => run.info.lines[i]?.color ?? SERIES_COLORS[i % SERIES_COLORS.length];

function place(run: ScriptRun, s: MarketSession, o: SOrder): string {
  const now = s.now();
  if (o.kind === 'cancel') {
    paper.cancelAll(now, s.id);
    return 'SIM orders cancelled';
  }
  if (o.kind === 'flat') {
    paper.flatten(s.id, s.book, now);
    return 'SIM position closed';
  }
  if (isAggregate(s.id)) return 'SIM order refused: a combined book cannot be traded';
  if (!s.book.ready) return 'SIM order refused: no order book yet';
  const lot = s.inst.lotSize || 0;
  const qty = lot ? +(Math.floor(o.qty / lot + 1e-9) * lot).toPrecision(12) : o.qty;
  if (!qty) return `SIM order refused: ${o.qty} is below the smallest size ${lot}`;
  const px = (v?: number) => (v === undefined || !Number.isFinite(v) ? undefined : s.book.toPrice(s.book.toPi(v)));
  const limit = px(o.limit),
    stopPx = px(o.stop),
    tp = px(o.target),
    sl = px(o.stopLoss);
  const type = stopPx !== undefined ? (limit !== undefined ? 'stop-limit' : 'stop') : limit !== undefined ? 'limit' : 'market';
  const r = paper.place({ symbol: s.id, side: o.side, type, qty, price: limit, stopPx, reduceOnly: false, postOnly: false, tif: type === 'market' ? 'IOC' : 'GTC', bracket: tp !== undefined || sl !== undefined ? { tp, sl } : undefined }, s.book, now);
  return `SIM ${o.side} ${qty} ${type}: ${r.status}${r.reason ? ` (${r.reason})` : r.avgPx ? ` at ${+r.avgPx.toPrecision(10)}` : ''}`;
}

/** finished bars, and the one forming, for every bar length the script asked for that has history */
async function history(s: MarketSession, lens: string[]) {
  const out: Extract<ToScript, { k: 'start' }>['history'] = {};
  if (s.kind === 'replay') return out; // today's bars would show a replay its future
  await Promise.all(
    lens
      .filter((x) => INTERVAL_MS[x])
      .map(async (x) => {
        const k = klineSymbol(s.id);
        const c = await klines(k.id, x, 501);
        const until = s.now();
        const b: SBar[] = c.map((q) => ({ time: q.t, open: q.o, high: q.h, low: q.l, close: q.c, volume: q.v, delta: q.vb === undefined ? NaN : 2 * q.vb - q.v, past: true }));
        const last = b.at(-1);
        const forming = last && last.time + INTERVAL_MS[x] > until ? b.pop() : undefined;
        // another venue's unfinished bar would not match this one's trades
        out[x] = { bars: b, forming: k.substituted ? undefined : forming, until };
      }),
  );
  return out;
}

export function startScript(id: string, symbol: string, code: string, params: Record<string, number>, sim: boolean): ScriptRun {
  runs.get(id)?.stop();
  let worker: Worker | null = null,
    ses: MarketSession | null = null,
    held = false,
    cancel: Cancel | null = null,
    waiting = 0,
    lastBook = -1,
    lastPrice = 0,
    warned = false;
  let trades: STrade[] = [];
  const hook = (s: MarketSession, t: Trade) => {
    if (s === ses && trades.length < 50_000) trades.push({ time: t.ts, price: t.price, size: t.size, side: t.side });
  };
  const run: ScriptRun = {
    symbol,
    status: 'starting',
    error: '',
    info: { lines: [], params: [], bars: [] },
    lines: [],
    price: { t: [], v: [] },
    marks: [],
    logs: [],
    sim,
    version: 0,
    stop: (why = '') => {
      if (run.status === 'stopped') return;
      run.status = 'stopped';
      run.error = why;
      run.version++;
      cancel?.();
      sessionHooks.trade.delete(hook);
      worker?.terminate();
      worker = null;
      if (held) sessions.release(symbol);
      held = false;
    },
  };
  runs.set(id, run);
  const log = (text: string) => {
    run.logs.push({ t: ses?.now() ?? Date.now(), text });
    if (run.logs.length > 500) run.logs.splice(0, 100);
    run.version++;
  };
  const send = (m: ToScript) => {
    waiting++;
    worker?.postMessage(m);
  };
  const begin = async (s: MarketSession) => {
    let h: Awaited<ReturnType<typeof history>> = {};
    try {
      h = await history(s, run.info.bars);
    } catch (e: any) {
      log(`no past bars: ${e?.message ?? e}`);
    }
    if (run.status === 'stopped') return;
    const lens = Object.keys(h).sort((a, b) => INTERVAL_MS[a] - INTERVAL_MS[b]);
    if (lens.length) for (const b of h[lens[0]].bars) push(run.price, b.time + INTERVAL_MS[lens[0]], b.close);
    send({ k: 'start', history: h });
    run.status = 'running';
    run.version++;
    cancel = every(() => {
      // a script stuck in an endless loop never answers
      if (waiting > 60) return run.stop('the script does not respond and was ended (an endless loop?)');
      const now = s.now();
      const book = s.book.ready && s.bookVersion !== lastBook ? { time: now, bid: s.book.toPrice(s.book.bestBid), ask: s.book.toPrice(s.book.bestAsk), bids: levels(s, 1), asks: levels(s, -1) } : null;
      lastBook = s.bookVersion;
      const last = s.store.length ? s.store.price[s.store.idx(s.store.length - 1)] : NaN;
      if (now - lastPrice >= 250 && Number.isFinite(last)) {
        lastPrice = now;
        push(run.price, now, last);
      }
      const p = paper.positions.get(s.id);
      send({ k: 'data', now, trades, book, pos: { qty: p?.qty ?? 0, avg: p?.avgPx ?? 0, equity: paper.equity() } });
      trades = [];
    }, 100);
  };
  (async () => {
    try {
      if (symbol.startsWith('REPLAY:')) {
        ses = sessions.get(symbol) ?? null;
        if (!ses) throw new Error('the replay is not loaded');
      } else {
        ses = await sessions.acquire(symbol);
        held = true;
        if ((run.status as string) === 'stopped') {
          sessions.release(symbol);
          held = false;
          return;
        }
      }
      const s = ses;
      sessionHooks.trade.add(hook);
      worker = new Worker(new URL('../engines/scriptWorker.ts', import.meta.url), { type: 'module' });
      worker.onerror = (e) => run.stop(e.message || 'the script failed');
      worker.onmessage = (e: MessageEvent<FromScript>) => {
        waiting = 0;
        const m = e.data;
        if (m.k === 'fail') return run.stop(m.error);
        if (m.k === 'info') {
          run.info = m.info;
          run.lines = m.info.lines.map(() => ({ t: [], v: [] }));
          void begin(s);
          return;
        }
        const o = m.out;
        for (const [i, t, v] of o.points) if (run.lines[i]) push(run.lines[i], t, v);
        run.marks.push(...o.marks);
        if (run.marks.length > 2000) run.marks.splice(0, 500);
        for (const x of o.logs) log(x);
        for (const x of o.alerts) {
          log(`alert: ${x}`);
          notify(symbol, x, 880);
        }
        for (const x of o.orders) {
          if (run.sim) log(place(run, s, x));
          else if (!warned) {
            warned = true;
            log('the script asked for a simulated order: tick "SIM orders" to allow that');
          }
        }
        run.version++;
        if (o.stopped) run.stop(o.stopped);
      };
      send({ k: 'init', code, params, market: { symbol, tick: s.inst.tickSize, lot: s.inst.lotSize } });
      // a script that never finishes its first pass
      const t0 = Date.now();
      const guard = every(() => {
        if (run.status !== 'starting') return guard();
        if (Date.now() - t0 > 20_000 && waiting) {
          guard();
          run.stop('the script does not respond and was ended (an endless loop?)');
        }
      }, 1000);
    } catch (e: any) {
      run.stop(String(e?.message ?? e));
    }
  })();
  return run;
}

function levels(s: MarketSession, side: 1 | -1): [number, number][] {
  return s.book.top(side, 20).map(([pi, q]) => [s.book.toPrice(pi), q]);
}

// a script ends when its panel is closed
useWS.subscribe((st) => {
  for (const [id, r] of runs)
    if (!id.startsWith('popout') && !st.workspaces.some((w) => w.panels[id])) {
      r.stop();
      runs.delete(id);
    }
});

/** price lines and marks of the scripts running on a market, drawn over a chart or heatmap */
export function drawScripts(ctx: CanvasRenderingContext2D, symbol: string, g: { X: (t: number) => number; Y: (p: number) => number; t0: number; t1: number; w: number; h: number }) {
  for (const r of runs.values()) {
    if (r.symbol !== symbol || r.status !== 'running') continue;
    drawRun(ctx, r, g);
  }
}
export function drawRun(ctx: CanvasRenderingContext2D, r: ScriptRun, g: { X: (t: number) => number; Y: (p: number) => number; t0: number; t1: number; w: number; h: number }, lines = true) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, g.w, g.h);
  ctx.clip();
  if (lines)
    r.info.lines.forEach((l, i) => {
      if (l.pane !== 'price') return;
      const { t, v } = r.lines[i];
      let a = 0,
        b = t.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (t[m] < g.t0) a = m + 1;
        else b = m;
      }
      ctx.strokeStyle = colorOf(r, i);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let pen = false;
      for (let k = Math.max(0, a - 1); k < t.length; k++) {
        if (!Number.isFinite(v[k])) {
          pen = false;
          continue;
        }
        if (pen) ctx.lineTo(g.X(t[k]), g.Y(v[k]));
        else ctx.moveTo(g.X(t[k]), g.Y(v[k]));
        pen = true;
        if (t[k] > g.t1) break;
      }
      ctx.stroke();
    });
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const m of r.marks) {
    if (m.t < g.t0 || m.t > g.t1 || !Number.isFinite(m.price)) continue;
    const x = g.X(m.t),
      y = g.Y(m.price),
      up = m.side >= 0;
    ctx.fillStyle = m.side > 0 ? '#3cb98e' : m.side < 0 ? '#e0667a' : '#d9ab58';
    ctx.beginPath();
    ctx.moveTo(x, y + (up ? 2 : -2));
    ctx.lineTo(x - 4, y + (up ? 9 : -9));
    ctx.lineTo(x + 4, y + (up ? 9 : -9));
    ctx.fill();
    ctx.fillText(m.text, x, y + (up ? 16 : -16));
  }
  ctx.restore();
}
