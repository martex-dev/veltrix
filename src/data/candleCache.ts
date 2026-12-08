/** Recent candles shared by all panels: loaded once per instrument and length, then only extended. */
import type { Candle } from '../core/types';
import { INTERVAL_MS, klines, klinesHistory } from './binance';

interface Entry {
  at: number;
  count: number;
  p: Promise<Candle[]>;
  list: Candle[];
}
const cache = new Map<string, Entry>();

/** the last `count` candles or more, at most half a minute old */
export function recentCandles(id: string, interval: string, count: number): Promise<Candle[]> {
  const key = `${id}|${interval}`;
  const c = cache.get(key);
  if (c && c.count >= count && Date.now() - c.at < 30_000) return c.p;
  const have = c && c.count >= count ? c.list : [];
  const n = Math.max(count, c?.count ?? 0);
  const all = () => klinesHistory(id, interval, n);
  const missing = have.length ? Math.ceil((Date.now() - have[have.length - 1].t) / (INTERVAL_MS[interval] ?? 60_000)) + 3 : Infinity;
  const p = (missing <= 500 ? klines(id, interval, missing).then((f) => (f[0] && f[0].t <= have[have.length - 1].t ? [...have.filter((x) => x.t < f[0].t), ...f] : all())) : all()).then((list) => {
    const e = cache.get(key);
    if (e?.p === p) e.list = list;
    return list;
  });
  const e: Entry = { at: Date.now(), count: n, p, list: have };
  cache.set(key, e);
  p.catch(() => cache.get(key) === e && cache.delete(key));
  return p;
}
