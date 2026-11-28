/**
 * Alert engine (Bloomberg ALRT, Bookmap voice alerts, Jigsaw tape alerts,
 * MotiveWave study alerts). Rules are evaluated against live sessions:
 *  - price crossing (on trades)
 *  - VFL formula on candles of a chosen interval (on bar close)
 *  - order-flow events (large trade, sweep, iceberg, pulled liquidity…)
 *  - funding-rate threshold (on mark updates)
 */
import { create } from 'zustand';
import { sessionHooks } from '../data/session';
import { compile } from '../engines/formula';
import { klines } from '../data/binance';
import { useToasts } from '../ui/components/common';
import type { FlowEventKind } from '../engines/orderflow';

export type AlertKind = 'price-above' | 'price-below' | 'formula' | 'flow' | 'funding-above' | 'funding-below';

export interface AlertRule {
  id: string;
  symbol: string;
  kind: AlertKind;
  value: number;
  formula?: string;
  interval?: string;
  flowKind?: FlowEventKind;
  minSize?: number;
  repeat: boolean;
  enabled: boolean;
  sound: boolean;
  created: number;
  lastFired?: number;
  note?: string;
}

export interface AlertHit {
  id: string;
  rule: string;
  ts: number;
  symbol: string;
  text: string;
}

const LS = 'veltrix.alerts.v1';
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(LS) ?? 'null');
  } catch {
    return null;
  }
})();

interface AS {
  rules: AlertRule[];
  hits: AlertHit[];
  add: (r: Omit<AlertRule, 'id' | 'created' | 'enabled'>) => void;
  remove: (id: string) => void;
  toggle: (id: string) => void;
  clearHits: () => void;
}

export const useAlerts = create<AS>((set) => ({
  rules: saved?.rules ?? [],
  hits: saved?.hits ?? [],
  add: (r) => set((s) => ({ rules: [...s.rules, { ...r, id: Math.random().toString(36).slice(2, 9), created: Date.now(), enabled: true }] })),
  remove: (id) => set((s) => ({ rules: s.rules.filter((x) => x.id !== id) })),
  toggle: (id) => set((s) => ({ rules: s.rules.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)) })),
  clearHits: () => set({ hits: [] }),
}));
useAlerts.subscribe((s) => {
  try {
    localStorage.setItem(LS, JSON.stringify({ rules: s.rules, hits: s.hits.slice(-300) }));
  } catch {
    /* ignore */
  }
});

let audio: AudioContext | null = null;
export function beep(freq = 880, ms = 140) {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(),
      g = audio.createGain();
    o.frequency.value = freq;
    g.gain.value = 0.06;
    o.connect(g).connect(audio.destination);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000);
    o.stop(audio.currentTime + ms / 1000 + 0.02);
  } catch {
    /* audio blocked */
  }
}

function fire(r: AlertRule, text: string, ts = Date.now()) {
  const st = useAlerts.getState();
  const hit: AlertHit = { id: Math.random().toString(36).slice(2), rule: r.id, ts, symbol: r.symbol, text };
  useAlerts.setState({
    hits: [...st.hits.slice(-299), hit],
    rules: st.rules.map((x) => (x.id === r.id ? { ...x, lastFired: ts, enabled: r.repeat ? x.enabled : false } : x)),
  });
  useToasts.getState().push(`🔔 ${r.symbol.split(':')[1] ?? r.symbol} — ${text}`, '#f5b544');
  if (r.sound) beep(r.kind.startsWith('price') ? 990 : 660);
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification('Veltrix alert', { body: `${r.symbol}: ${text}` });
    } catch {
      /* ignore */
    }
  }
}

const lastPx = new Map<string, number>();
sessionHooks.trade.add((s, t) => {
  const prev = lastPx.get(s.id);
  lastPx.set(s.id, t.price);
  if (prev === undefined) return;
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.symbol !== s.id) continue;
    if (r.lastFired && t.ts - r.lastFired < 10_000) continue; // debounce
    if (r.kind === 'price-above' && prev < r.value && t.price >= r.value) fire(r, `price crossed above ${r.value} (last ${t.price})`, t.ts);
    if (r.kind === 'price-below' && prev > r.value && t.price <= r.value) fire(r, `price crossed below ${r.value} (last ${t.price})`, t.ts);
  }
});

sessionHooks.flow.add((s, e) => {
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.kind !== 'flow' || r.symbol !== s.id || r.flowKind !== e.kind) continue;
    if (r.minSize && e.size < r.minSize) continue;
    if (r.lastFired && e.ts - r.lastFired < 3000) continue;
    fire(r, `${e.kind}${e.certainty === 'heuristic' ? ' (heuristic)' : ''} ${e.side} ${e.size.toFixed(3)} @ ${e.price} — ${e.detail}`, e.ts);
  }
});

sessionHooks.mark.add((s, m) => {
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.symbol !== s.id) continue;
    if (r.lastFired && m.ts - r.lastFired < 60_000) continue;
    if (r.kind === 'funding-above' && m.funding * 100 >= r.value) fire(r, `funding ${(m.funding * 100).toFixed(4)}% ≥ ${r.value}%`, m.ts);
    if (r.kind === 'funding-below' && m.funding * 100 <= r.value) fire(r, `funding ${(m.funding * 100).toFixed(4)}% ≤ ${r.value}%`, m.ts);
  }
});

// formula alerts: evaluated on the last CLOSED bar every 30 s
const lastBar = new Map<string, number>();
setInterval(async () => {
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.kind !== 'formula' || !r.formula) continue;
    try {
      const c = await klines(r.symbol, r.interval ?? '1m', 300);
      const closed = c.slice(0, -1); // exclude the forming bar
      const f = compile(r.formula);
      const out = f({ o: closed.map((x) => x.o), h: closed.map((x) => x.h), l: closed.map((x) => x.l), c: closed.map((x) => x.c), v: closed.map((x) => x.v), vb: closed.map((x) => x.vb ?? NaN), t: closed.map((x) => x.t) });
      const bt = closed[closed.length - 1].t;
      if (out[out.length - 1] && lastBar.get(r.id) !== bt) {
        lastBar.set(r.id, bt);
        fire(r, `formula true on ${r.interval} bar ${new Date(bt).toLocaleTimeString()}: ${r.formula}`);
      }
    } catch (e) {
      console.warn('[alerts] formula', e);
    }
  }
}, 30_000);
