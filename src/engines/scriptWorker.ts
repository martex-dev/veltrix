/// <reference lib="webworker" />
/**
 * Runs one user script away from the page. The network and storage are taken away first and code cannot be built
 * from text later on: a guard against accidents and careless copy-paste, not a licence to run code you do not trust.
 */
import { ScriptRuntime, type SBar, type SBook, type ScriptInfo, type ScriptOut, type STrade } from './script';

export type ToScript =
  | { k: 'init'; code: string; params: Record<string, number>; market: { symbol: string; tick: number; lot: number } }
  | { k: 'start'; history: Record<string, { bars: SBar[]; forming?: SBar; until: number }> }
  | { k: 'data'; now: number; trades: STrade[]; book: SBook | null; pos: { qty: number; avg: number; equity: number } };
export type FromScript = { k: 'info'; info: ScriptInfo } | { k: 'out'; out: ScriptOut } | { k: 'fail'; error: string };

const scope = self as any;
const send = scope.postMessage.bind(scope) as (m: FromScript) => void;
const F = Function;
for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'RTCPeerConnection', 'postMessage', 'Function', 'eval', 'navigator', 'close'])
  try {
    Object.defineProperty(scope, k, { value: undefined, writable: false, configurable: false });
  } catch {
    /* not defined here, or fixed */
  }
for (const f of [function () {}, async function () {}, function* () {}, async function* () {}])
  Object.defineProperty(Object.getPrototypeOf(f), 'constructor', { value: undefined, writable: false, configurable: false });

let rt: ScriptRuntime | null = null;
scope.onmessage = (e: MessageEvent<ToScript>) => {
  const m = e.data;
  try {
    if (m.k === 'init') {
      if (/\bimport\b/.test(m.code)) throw new Error('"import" cannot be used in a script');
      rt = new ScriptRuntime(m.code, m.params, m.market, (names, code) => new F(...names, code) as any);
      send({ k: 'info', info: rt.info() });
    } else if (rt && m.k === 'start') {
      rt.start(m.history);
      send({ k: 'out', out: rt.drain() });
    } else if (rt && m.k === 'data') {
      for (const t of m.trades) rt.trade(t);
      if (m.book) rt.book(m.book);
      rt.tick(m.now, m.pos);
      send({ k: 'out', out: rt.drain() });
    }
  } catch (x: any) {
    send({ k: 'fail', error: String(x?.message ?? x) });
  }
};
