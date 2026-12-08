/**
 * Speed gauges (MotiveWave "Speed Gauge"): how fast something happens over a short window. MotiveWave does not publish
 * how its dial is scaled; here full scale is the 99th percentile of the same quantity over the last minutes, so a
 * needle near the end means "unusual for this market now".
 */
import type { TradeStore } from './tradeStore';

export const GAUGE_STATS = {
  ticks: { name: 'Ticks', signed: false, unit: 'trades' },
  volume: { name: 'Volume', signed: false, unit: '' },
  bidVol: { name: 'Sell volume (at bid)', signed: false, unit: '' },
  askVol: { name: 'Buy volume (at ask)', signed: false, unit: '' },
  delta: { name: 'Delta', signed: true, unit: '' },
  range: { name: 'Price range', signed: false, unit: 'price' },
  move: { name: 'Price change', signed: true, unit: 'price' },
  spread: { name: 'Best bid − best ask size', signed: true, unit: '' },
  dom: { name: 'Book: bids − asks', signed: true, unit: '' },
} as const;
export type GaugeStat = keyof typeof GAUGE_STATS;
export const isBookStat = (s: GaugeStat): s is 'spread' | 'dom' => s === 'spread' || s === 'dom';

/** the statistic over trades with t0 ≤ ts < t1 */
export function windowStat(store: TradeStore, stat: GaugeStat, t0: number, t1 = Infinity): number {
  let n = 0,
    b = 0,
    a = 0,
    hi = -Infinity,
    lo = Infinity,
    first = NaN,
    last = NaN;
  for (let k = store.lowerBound(t0); k < store.length; k++) {
    const i = store.idx(k);
    if (store.ts[i] >= t1) break;
    n++;
    if (store.side[i] > 0) a += store.size[i];
    else b += store.size[i];
    const p = store.price[i];
    if (p > hi) hi = p;
    if (p < lo) lo = p;
    if (n === 1) first = p;
    last = p;
  }
  switch (stat) {
    case 'ticks':
      return n;
    case 'volume':
      return a + b;
    case 'bidVol':
      return b;
    case 'askVol':
      return a;
    case 'delta':
      return a - b;
    case 'range':
      return n ? hi - lo : 0;
    case 'move':
      return n ? last - first : 0;
    default:
      return NaN;
  }
}

/** one value per second, oldest first: the statistic over the `secs` seconds that end there */
export function gaugeSeries(store: TradeStore, stat: GaugeStat, secs: number, now: number, back: number): number[] {
  const out: number[] = [];
  const first = store.firstTs();
  for (let k = back - 1; k >= 0; k--) {
    const end = now - k * 1000;
    if (store.length && end - secs * 1000 >= first) out.push(windowStat(store, stat, end - secs * 1000, end + (k === 0 ? 1 : 0)));
  }
  return out;
}

/** full scale of a dial: the q-quantile of the magnitudes, never zero */
export function dialScale(x: number[], q = 0.99): number {
  const v = x.filter((y) => Number.isFinite(y)).map(Math.abs).sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] || v[v.length - 1] || 1 : 1;
}
