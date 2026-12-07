import type { Candle } from '../core/types';

/** candles → CSV: ISO-8601 UTC bar-open times, full precision without exponents' rounding, unknown values empty */
export function candlesCsv(data: Candle[]): string {
  const n = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '' : String(v));
  return ['time,open,high,low,close,volume,taker_buy_volume', ...data.map((c) => [new Date(c.t).toISOString(), n(c.o), n(c.h), n(c.l), n(c.c), n(c.v), n(c.vb)].join(','))].join('\n') + '\n';
}
