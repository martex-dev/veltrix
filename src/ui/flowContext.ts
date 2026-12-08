/**
 * Location context of the footprint: session volume profile, VWAP bands and key levels since 00:00 UTC,
 * plus plain candles from before the first loaded trade.
 *
 * Trades reach back only about twenty minutes, so all of this comes from one-minute candles. The
 * profile spreads each minute's volume over its range and is therefore approximate (labelled so).
 */
import { useEffect, useState } from 'react';
import { klines, klinesHistory } from '../data/binance';
import { klineSymbol } from '../data/instruments';
import { candleProfile } from '../engines/levels';
import { vwapSeries, type VolumeProfile } from '../engines/profile';
import type { Candle } from '../core/types';

const DAY = 86_400_000;

export interface FlowContext {
  candles: Candle[];
  /** since 00:00 UTC: row r covers [r, r+1) × step in price */
  profile: VolumeProfile;
  step: number;
  t: number[];
  vwap: number[];
  sd: number[];
  levels: { price: number; label: string }[];
}

export function flowContext(candles: Candle[], now: number, step: number): FlowContext | null {
  if (!candles.length) return null;
  const day = Math.floor(now / DAY) * DAY;
  const today = candles.filter((c) => c.t >= day);
  const before = candles.filter((c) => c.t >= day - DAY && c.t < day);
  const profile = candleProfile(today, step);
  const v = vwapSeries(today.map((c) => c.t), today.map((c) => c.h), today.map((c) => c.l), today.map((c) => c.c), today.map((c) => c.v));
  const levels: FlowContext['levels'] = [];
  if (today.length) {
    levels.push({ price: (profile.poc + 0.5) * step, label: 'POC' }, { price: (profile.vah + 1) * step, label: 'VAH' }, { price: profile.val * step, label: 'VAL' });
    levels.push({ price: today[0].o, label: 'Open' });
  }
  // yesterday only if it is complete: part of a day would give a wrong high and low
  if (before.length && before[0].t <= day - DAY + 60_000) {
    levels.push({ price: Math.max(...before.map((c) => c.h)), label: 'PDH' }, { price: Math.min(...before.map((c) => c.l)), label: 'PDL' });
  }
  return { candles, profile, step, t: today.map((c) => c.t), vwap: v.vwap, sd: v.sd, levels };
}

/** one-minute candles joined into bars of `ms`, only those that end at or before `until` */
export function historyBars(candles: Candle[], ms: number, until: number): { t0: number; o: number; h: number; l: number; c: number; v: number; delta: number }[] {
  if (ms < 60_000 || ms % 60_000 !== 0) return [];
  const out: ReturnType<typeof historyBars> = [];
  for (const c of candles) {
    const t0 = Math.floor(c.t / ms) * ms;
    if (t0 + ms > until) break;
    const d = c.vb !== undefined ? 2 * c.vb - c.v : 0;
    const l = out[out.length - 1];
    if (l && l.t0 === t0) {
      l.h = Math.max(l.h, c.h);
      l.l = Math.min(l.l, c.l);
      l.c = c.c;
      l.v += c.v;
      l.delta += d;
    } else out.push({ t0, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, delta: d });
  }
  return out;
}

const cache = new Map<string, { at: number; p: Promise<Candle[]>; list: Candle[] }>();
/** one-minute candles of the last two days, shared by all panels, extended once a minute */
function minutes(id: string): Promise<Candle[]> {
  const c = cache.get(id);
  if (c && Date.now() - c.at < 30_000) return c.p;
  const p = (c?.list.length ? klines(id, '1m', 10).then((f) => (f[0] && f[0].t <= c.list[c.list.length - 1].t ? [...c.list.filter((x) => x.t < f[0].t), ...f] : klinesHistory(id, '1m', 2900))) : klinesHistory(id, '1m', 2900)).then((list) => {
    cache.set(id, { at: Date.now(), p: Promise.resolve(list), list });
    return list;
  });
  cache.set(id, { at: Date.now(), p, list: c?.list ?? [] });
  p.catch(() => cache.delete(id));
  return p;
}

/** context of an instrument (null while loading, for replays, or when no candles exist); `step` = profile row in price */
export function useFlowContext(symbol: string, step: number): FlowContext | null {
  const [ctx, setCtx] = useState<{ key: string; v: FlowContext } | null>(null);
  const key = `${symbol}|${step}`;
  useEffect(() => {
    if (!symbol || symbol.startsWith('REPLAY:') || !(step > 0)) return;
    let alive = true;
    const load = () =>
      minutes(klineSymbol(symbol).id)
        .then((list) => {
          const v = flowContext(list, Date.now(), step);
          if (alive && v) setCtx({ key, v });
        })
        .catch(() => undefined); // context is a background: without it the footprint still works
    load();
    const t = setInterval(load, 60_000);
    return () => ((alive = false), clearInterval(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return ctx?.key === key ? ctx.v : null;
}
