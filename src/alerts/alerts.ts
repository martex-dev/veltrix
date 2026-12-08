/**
 * Alert engine (Bloomberg ALRT, Bookmap voice alerts, Jigsaw tape alerts,
 * MotiveWave study alerts). Rules are evaluated against live sessions:
 *  - price crossing (on trades)
 *  - VFL formula on candles of a chosen interval (on bar close)
 *  - order-flow events (large trade, sweep, iceberg, pulled liquidity…)
 *  - funding-rate threshold (on mark updates)
 *  - price crossing a line drawn on a chart (horizontal, trend ray, channel edge)
 *  - CVD divergence: price makes a new swing extreme that cumulative delta does not confirm
 *  - Bookmap-style bursts: absorption / sweep / iceberg / stop volume ≥ V within T, with message templates
 */
import { every } from '../core/clock';
import { create } from 'zustand';
import { sessionHooks, sessions } from '../data/session';
import { paper } from '../paper/instance';
import { isAggregate } from '../data/instruments';
import { compile } from '../engines/formula';
import { cvdDivergences, divText } from '../engines/cvdDiv';
import { isGuestWindow } from '../core/shared';
import { klines } from '../data/binance';
import { klineSymbol } from '../data/instruments';
import { keepOpen } from '../data/keepOpen';
import { useToasts } from '../ui/components/common';
import type { FlowEventKind } from '../engines/orderflow';
import { activeAt, BurstTracker, LargeTradeTracker, DEFAULT_TEMPLATE, lineCross, renderTemplate, type AlertLine, type BurstKind } from './rules';

export type AlertKind = 'price-above' | 'price-below' | 'formula' | 'flow' | 'funding-above' | 'funding-below' | 'line-cross' | 'burst' | 'large' | 'cvd-div';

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
  /** line-cross: the drawn line (chart time/price) */
  line?: AlertLine;
  /** burst: what to watch, the window, the minimum distinct levels (sweep) and the message template */
  burstKind?: BurstKind;
  windowMs?: number;
  levels?: number;
  template?: string;
  /** large: alert on whole tapes (one aggressive order) or on individual trade events */
  unit?: 'tape' | 'trade';
  /** read the message aloud */
  voice?: boolean;
  /** order on the SIMULATED account when the alert fires; 'flat' closes the position */
  trade?: { side: 'buy' | 'sell' | 'flat'; qty: number };
  /** minutes of the (local) day between which the rule is active, and the time it ends */
  hours?: [number, number];
  until?: number;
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

/** the rule's simulated order; returns what happened, for the log */
function tradeOn(r: AlertRule): string {
  if (!r.trade) return '';
  const s = sessions.get(r.symbol);
  if (!s || isAggregate(r.symbol) || !s.book.ready) return ' · SIM order not placed: no order book';
  const now = s.now();
  if (r.trade.side === 'flat') {
    const q = paper.positions.get(r.symbol)?.qty ?? 0;
    paper.flatten(r.symbol, s.book, now);
    return q ? ` · SIM position ${q} closed` : ' · SIM: no position to close';
  }
  const o = paper.enter({ symbol: r.symbol, side: r.trade.side, type: 'market', qty: r.trade.qty, reduceOnly: false, postOnly: false, tif: 'IOC' }, s.book, now, s.inst.lotSize);
  return ` · SIM ${o.side} ${o.qty} ${o.status}${o.reason ? `: ${o.reason}` : ` @ ${+o.avgPx.toFixed(6)}`}`;
}

function fire(r: AlertRule, text: string, ts = Date.now()) {
  if (!activeAt(r, ts)) {
    if (r.until !== undefined && ts >= r.until) useAlerts.setState((st) => ({ rules: st.rules.map((x) => (x.id === r.id ? { ...x, enabled: false } : x)) }));
    return;
  }
  text += tradeOn(r);
  if (r.voice) speak(`${(r.symbol.split(':')[1] ?? r.symbol).replace(/USD[TC]?$/, '')}. ${text}`);
  const st = useAlerts.getState();
  const hit: AlertHit = { id: Math.random().toString(36).slice(2), rule: r.id, ts, symbol: r.symbol, text };
  useAlerts.setState({
    hits: [...st.hits.slice(-299), hit],
    rules: st.rules.map((x) => (x.id === r.id ? { ...x, lastFired: ts, enabled: r.repeat ? x.enabled : false } : x)),
  });
  announce(r.symbol, text, r.sound ? (r.kind.startsWith('price') ? 990 : 660) : 0);
}

/** log, toast, beep (0 Hz = silent) and desktop notification for something that is not a saved rule (e.g. a scan hit) */
export function notify(symbol: string, text: string, freq = 0) {
  const st = useAlerts.getState();
  useAlerts.setState({ hits: [...st.hits.slice(-299), { id: Math.random().toString(36).slice(2), rule: '', ts: Date.now(), symbol, text }] });
  announce(symbol, text, freq);
}

/** read a message aloud with the system's voice; a backlog older than a few messages is dropped */
let spoken = 0;
export function speak(text: string) {
  try {
    if (typeof speechSynthesis === 'undefined') return;
    if (spoken > 3) (speechSynthesis.cancel(), (spoken = 0));
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en';
    spoken++;
    u.onend = u.onerror = () => (spoken = Math.max(0, spoken - 1));
    speechSynthesis.speak(u);
  } catch {
    /* no voices */
  }
}

function announce(symbol: string, text: string, freq: number) {
  useToasts.getState().push(`🔔 ${symbol.split(':')[1] ?? symbol} — ${text}`, '#f5b544');
  if (freq) beep(freq);
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification('Veltrix alert', { body: `${symbol}: ${text}` });
    } catch {
      /* ignore */
    }
  }
}

/** burst detectors per rule (rebuilt when the rule's parameters change) */
const trackers = new Map<string, { sig: string; tr: BurstTracker }>();
function trackerFor(r: AlertRule) {
  const sig = `${r.burstKind}|${r.value}|${r.windowMs}|${r.levels}`;
  let x = trackers.get(r.id);
  if (!x || x.sig !== sig) trackers.set(r.id, (x = { sig, tr: new BurstTracker(r.burstKind!, r.value, r.windowMs ?? 1000, r.levels ?? 1) }));
  return x.tr;
}
function burstText(r: AlertRule, h: { type: string; side: string; size: number; price: number; time: number }, symbol: string) {
  const [exchange, sym] = symbol.split(':');
  const label = { absorption: 'Absorption', sweep: 'Sweep', iceberg: 'Iceberg', stop: 'Stop' }[h.type] ?? h.type;
  return renderTemplate(r.template || DEFAULT_TEMPLATE, { ...h, type: label, symbol: sym ?? symbol, exchange: exchange ?? '' });
}

/** Large Trades: one tracker per rule; on order-level venues tapes come from taker ids instead */
const larges = new Map<string, { sig: string; tr: LargeTradeTracker }>();
function largeFor(r: AlertRule) {
  const sig = `${r.unit}|${r.value}`;
  let x = larges.get(r.id);
  if (!x || x.sig !== sig) larges.set(r.id, (x = { sig, tr: new LargeTradeTracker(r.unit ?? 'tape', r.value) }));
  return x.tr;
}
const observedTapes = (symbol: string) => symbol.startsWith('COINBASE:');
function fireLarge(r: AlertRule, h: { side: 1 | -1; size: number; price: number; fills: number; levels: number }, ts: number, how: string) {
  const sym = r.symbol.split(':')[1] ?? r.symbol;
  const what = r.unit === 'trade' ? 'trade' : `tape (${h.fills} fill${h.fills > 1 ? 's' : ''}${h.levels > 1 ? `, ${h.levels} levels` : ''}, ${how})`;
  fire(r, `Large ${h.side > 0 ? 'buy' : 'sell'} ${what} at ${sym}: ${+h.size.toFixed(4)} @ ${+h.price.toFixed(2)}`, ts);
}
sessionHooks.tape.add((s, t) => {
  for (const r of useAlerts.getState().rules)
    if (r.enabled && r.kind === 'large' && r.symbol === s.id && (r.unit ?? 'tape') === 'tape' && t.volume >= r.value) fireLarge(r, { side: t.side, size: t.volume, price: t.vwap, fills: t.fills, levels: t.makers }, t.t1, 'by order id');
});
every(() => {
  const now = Date.now();
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.kind !== 'large' || (r.unit ?? 'tape') !== 'tape' || observedTapes(r.symbol)) continue;
    const h = largeFor(r).flush(now, 300);
    if (h) fireLarge(r, h, h.t1, 'reconstructed');
  }
}, 250);

// alerts keep their symbols connected when no panel shows them (formula alerts poll candles instead)
keepOpen(() => useAlerts.getState().rules.filter((r) => r.enabled && r.kind !== 'formula' && r.kind !== 'cvd-div').map((r) => r.symbol));

const lastPx = new Map<string, number>();
const lastTs = new Map<string, number>();
sessionHooks.trade.add((s, t) => {
  const prev = lastPx.get(s.id);
  const prevT = lastTs.get(s.id) ?? t.ts;
  lastPx.set(s.id, t.price);
  lastTs.set(s.id, t.ts);
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.symbol !== s.id || r.kind !== 'burst' || (r.burstKind !== 'absorption' && r.burstKind !== 'sweep')) continue;
    const h = trackerFor(r).push(t.ts, t.price, t.size, t.side === 'buy' ? 1 : -1);
    if (h && !(r.lastFired && t.ts - r.lastFired < 1000)) fire(r, burstText(r, h, s.id), t.ts);
  }
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.symbol !== s.id || r.kind !== 'large') continue;
    if ((r.unit ?? 'tape') === 'tape' && observedTapes(s.id)) continue; // taker-id tapes arrive via the tape hook
    const h = largeFor(r).push(t.ts, t.price, t.size, t.side === 'buy' ? 1 : -1, Date.now());
    if (h) fireLarge(r, h, t.ts, 'reconstructed');
  }
  if (prev === undefined) return;
  for (const r of useAlerts.getState().rules) {
    if (!r.enabled || r.symbol !== s.id) continue;
    if (r.kind === 'line-cross' && r.line) {
      if (r.lastFired && t.ts - r.lastFired < 10_000) continue;
      const x = lineCross(r.line, { t: prevT, p: prev }, { t: t.ts, p: t.price });
      if (x) fire(r, `price crossed ${x === 'up' ? 'above' : 'below'} the ${r.note ?? 'drawn line'} (last ${t.price})`, t.ts);
      continue;
    }
    if (r.lastFired && t.ts - r.lastFired < 10_000) continue; // debounce
    if (r.kind === 'price-above' && prev < r.value && t.price >= r.value) fire(r, `price crossed above ${r.value} (last ${t.price})`, t.ts);
    if (r.kind === 'price-below' && prev > r.value && t.price <= r.value) fire(r, `price crossed below ${r.value} (last ${t.price})`, t.ts);
  }
});

sessionHooks.flow.add((s, e) => {
  // Bookmap-style iceberg / stop bursts from Veltrix's (heuristic) flow events
  if (e.kind === 'iceberg' || e.kind === 'stop-run')
    for (const r of useAlerts.getState().rules) {
      if (!r.enabled || r.kind !== 'burst' || r.symbol !== s.id) continue;
      if ((r.burstKind === 'iceberg' && e.kind !== 'iceberg') || (r.burstKind === 'stop' && e.kind !== 'stop-run') || (r.burstKind !== 'iceberg' && r.burstKind !== 'stop')) continue;
      const vol = e.kind === 'stop-run' ? (e.vol ?? 0) : e.size;
      // icebergs are signed by the aggressors trading into them (iceberg on the ask = buyers)
      const side: 1 | -1 = e.kind === 'iceberg' ? (e.side === 'ask' ? 1 : -1) : e.side === 'buy' ? 1 : -1;
      const h = vol > 0 ? trackerFor(r).push(e.ts, e.price, vol, side) : null;
      if (h) fire(r, burstText(r, h, s.id) + ' (heuristic)', e.ts);
    }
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
/** divergences on finished bars; `value` = bars on either side of a swing */
async function checkDivergence(r: AlertRule) {
  const c = (await klines(klineSymbol(r.symbol).id, r.interval ?? '1m', 300)).slice(0, -1);
  const d = cvdDivergences(c.map((x) => ({ h: x.h, l: x.l, delta: x.vb !== undefined ? 2 * x.vb - x.v : 0 })), { n: r.value > 0 ? r.value : 3, maxGap: 80 }).pop();
  // newly known on one of the last two bars (a poll may fall just after a close)
  if (!d || d.ci < c.length - 2) return;
  const t = c[d.i].t;
  if (lastBar.get(r.id) === t) return;
  lastBar.set(r.id, t);
  fire(r, `${d.side} CVD divergence on ${r.interval ?? '1m'}: ${divText(d)} (${d.p0} → ${d.p1}, CVD ${(d.cvd1 - d.cvd0).toFixed(2)})`);
}
every(async () => {
  if (isGuestWindow()) return; // the main window watches
  for (const r of useAlerts.getState().rules) {
    if (r.enabled && r.kind === 'cvd-div') await checkDivergence(r).catch((e) => console.warn('[alerts] divergence', e));
    if (!r.enabled || r.kind !== 'formula' || !r.formula) continue;
    try {
      const c = await klines(klineSymbol(r.symbol).id, r.interval ?? '1m', 300);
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
