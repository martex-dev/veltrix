/**
 * Market scanner logic (MotiveWave Scanner): study conditions written in VFL, harmonic patterns and
 * Elliott counts over many instruments and bar sizes. Pure: the panel loads the candles.
 */
import type { Candle } from '../core/types';
import { compile } from './formula';
import { elliott, harmonics, swings, waveName, type Rating } from './patterns';

export type ScanSpec =
  | { kind: 'study'; conditions: string[]; mode: 'all' | 'any'; lookback: number }
  | { kind: 'harmonic'; pct: number; tol: number; forming: boolean; names?: string[] }
  | { kind: 'elliott'; pct: number; /** waves to report: 2…5 = that wave has just ended */ waves: number[] };

export interface ScanHit {
  /** what matched, e.g. "Bat (bullish, forming)" */
  text: string;
  dir: 1 | -1 | 0;
  rating: Rating;
  /** 0…100, for sorting */
  score: number;
  barsBack: number;
  /** price level of interest (reversal zone, invalidation), NaN if none */
  level: number;
}

/** MotiveWave's documented study-scan score: 0 bars back Excellent, 1 Very good, 2–4 Good, 5+ Fair */
export const studyRating = (back: number): Rating => (back <= 0 ? 'Excellent' : back === 1 ? 'Very good' : back <= 4 ? 'Good' : 'Fair');

export const seriesOf = (b: Candle[]) => ({ o: b.map((x) => x.o), h: b.map((x) => x.h), l: b.map((x) => x.l), c: b.map((x) => x.c), v: b.map((x) => x.v), vb: b.map((x) => x.vb ?? NaN), t: b.map((x) => x.t) });

/** @param bars oldest first; the caller drops the forming bar if only closed bars should count */
export function scan(bars: Candle[], spec: ScanSpec): ScanHit[] {
  if (bars.length < 10) return [];
  const d = seriesOf(bars);
  const n = bars.length;
  if (spec.kind === 'study') {
    const conds = spec.conditions.filter((c) => c.trim());
    if (!conds.length) return [];
    const r = conds.map((c) => compile(c)(d));
    const truthy = (v: number) => v !== 0 && !isNaN(v);
    for (let back = 0; back <= Math.min(spec.lookback, n - 1); back++) {
      const i = n - 1 - back;
      // "all" must hold on the same bar, otherwise two unrelated events would count as one signal
      const met = r.map((s) => truthy(s[i]));
      if (spec.mode === 'all' ? met.every(Boolean) : met.some(Boolean)) {
        const text = conds.filter((_, k) => met[k]).join(' · ');
        return [{ text, dir: 0, rating: studyRating(back), score: 100 - back, barsBack: back, level: NaN }];
      }
    }
    return [];
  }
  const pv = swings(d.h, d.l, spec.pct / 100);
  const last = d.c[n - 1];
  if (spec.kind === 'harmonic')
    return harmonics(pv, { tol: spec.tol / 100, recent: 1, last, names: spec.names })
      .filter((x) => spec.forming || x.state === 'complete')
      .map((x) => ({ text: `${x.name} (${x.dir > 0 ? 'bullish' : 'bearish'}, ${x.state})`, dir: x.dir, rating: x.rating, score: x.score, barsBack: n - 1 - x.points[x.state === 'complete' ? 4 : 3].i, level: (x.prz[0] + x.prz[1]) / 2 }));
  return elliott(pv, 2)
    .filter((x) => spec.waves.includes(x.wave))
    .slice(0, 1)
    .map((x) => ({ text: `Wave ${waveName(x.wave)} of ${x.dir > 0 ? 'an up' : 'a down'} impulse`, dir: x.dir, rating: x.rating, score: x.score, barsBack: n - 1 - x.points[x.points.length - 1].i, level: x.invalidation }));
}

export const SCAN_PRESETS: { name: string; conditions: string[]; lookback: number }[] = [
  { name: 'RSI oversold turning up', conditions: ['crossover(rsi(close,14), 30)'], lookback: 3 },
  { name: 'RSI overbought turning down', conditions: ['crossunder(rsi(close,14), 70)'], lookback: 3 },
  { name: 'EMA 9 / 21 bullish cross', conditions: ['crossover(ema(close,9), ema(close,21))'], lookback: 3 },
  { name: 'EMA 9 / 21 bearish cross', conditions: ['crossunder(ema(close,9), ema(close,21))'], lookback: 3 },
  { name: '20-bar breakout on 2× volume', conditions: ['close > highest(high,20)[1]', 'relvol(20) > 2'], lookback: 2 },
  { name: '20-bar breakdown on 2× volume', conditions: ['close < lowest(low,20)[1]', 'relvol(20) > 2'], lookback: 2 },
  { name: 'Squeeze released upwards', conditions: ['ttm_on(20,2,1.5)[1] == 1', 'ttm_on(20,2,1.5) == 0', 'ttm(20,2,1.5) > 0'], lookback: 3 },
  { name: 'Squeeze released downwards', conditions: ['ttm_on(20,2,1.5)[1] == 1', 'ttm_on(20,2,1.5) == 0', 'ttm(20,2,1.5) < 0'], lookback: 3 },
  { name: 'Price up, delta down (bearish divergence)', conditions: ['close > highest(high,10)[1]', 'dsum(10) < 0'], lookback: 3 },
  { name: 'Price down, delta up (bullish divergence)', conditions: ['close < lowest(low,10)[1]', 'dsum(10) > 0'], lookback: 3 },
  { name: 'Strong trend (ADX > 30) above EMA 50', conditions: ['adx(14) > 30', 'close > ema(close,50)'], lookback: 0 },
  { name: 'Bullish engulfing', conditions: ['cdl_engulfing() == 1'], lookback: 1 },
  { name: 'Bearish engulfing', conditions: ['cdl_engulfing() == -1'], lookback: 1 },
  { name: 'Near previous-day high', conditions: ['abs(close / prevhl_ph(0) - 1) < 0.003'], lookback: 0 },
  { name: 'Near previous-day low', conditions: ['abs(close / prevhl_pl(0) - 1) < 0.003'], lookback: 0 },
];
