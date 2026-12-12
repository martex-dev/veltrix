/**
 * Regional and venue premiums, hour by hour, from public candles:
 *  - Coinbase premium: Coinbase <base>-USD close ÷ (Binance <base>USDT close × USDT-USD close) − 1.
 *    USDT is converted with Coinbase's own USDT-USD candles, so the premium is not just USDT trading below a dollar.
 *  - Korea premium ("kimchi"): Upbit KRW-<base> ÷ (Binance <base>USDT × USDT-USD × USD-KRW) − 1, with the ECB daily
 *    USD-KRW fix; and the same against Upbit's own KRW-USDT market, which removes the won's intraday moves and leaves
 *    the premium of the coin over the dollar stablecoin inside Korea.
 *  - USDT premium in Korea: Upbit KRW-USDT ÷ USD-KRW fix − 1 (local demand for dollars).
 * All series are hourly closes on the same open times; an hour missing on any leg is left out.
 */
import { klines } from './binance';
import { fiatHistory, fixAt } from './fx';
import { provenance } from './provenance';
import { getJSON } from './ws';

const HOUR = 3_600_000;

export interface PremiumPoint {
  t: number;
  /** premium as a fraction (0.001 = 0.1 %) */
  v: number;
}

/** Coinbase candles are [time s, low, high, open, close, volume], newest first, at most 300 a request */
async function coinbaseHourly(product: string, hours: number): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  let end = Math.floor(Date.now() / HOUR) * HOUR + HOUR;
  while (out.size < hours) {
    const start = end - 300 * HOUR;
    const rows = await getJSON<number[][]>(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=3600&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`);
    if (!rows.length) break;
    for (const r of rows) out.set(r[0] * 1000, r[4]);
    end = start;
  }
  return out;
}

/** Upbit hourly candles (200 a request), keyed by open time in UTC */
async function upbitHourly(market: string, hours: number): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  let to = '';
  while (out.size < hours) {
    const rows = await getJSON<any[]>(`https://api.upbit.com/v1/candles/minutes/60?market=${market}&count=200${to ? `&to=${encodeURIComponent(to)}` : ''}`);
    if (!rows.length) break;
    for (const r of rows) out.set(Date.parse(r.candle_date_time_utc + 'Z'), +r.trade_price);
    to = rows[rows.length - 1].candle_date_time_utc + 'Z';
    if (rows.length < 200) break;
  }
  return out;
}

async function binanceHourly(base: string, hours: number): Promise<Map<number, number>> {
  const c = await klines(`BINANCE:${base}USDT`, '1h', Math.min(1000, hours));
  return new Map(c.map((k) => [k.t, k.c]));
}

/** premium series from aligned legs: num[t] ÷ den(t) − 1 for every t present in all legs */
export function premiumSeries(num: Map<number, number>, den: (t: number) => number): PremiumPoint[] {
  const out: PremiumPoint[] = [];
  for (const [t, a] of num) {
    const b = den(t);
    if (a > 0 && b > 0) out.push({ t, v: a / b - 1 });
  }
  return out.sort((x, y) => x.t - y.t);
}

export async function coinbasePremium(base: string, hours = 240): Promise<PremiumPoint[]> {
  provenance.register({ key: `PREM:${base}:coinbase`, source: 'Coinbase candles (BASE-USD, USDT-USD) + Binance klines (BASEUSDT), 1 h', exchange: 'Coinbase / Binance', instrument: base, dataType: 'Coinbase premium (hourly closes)', kind: 'calculated', tsPrecision: 'min', updateFrequency: 'hourly candles, refreshed every 5 min', coverage: `last ${hours} h`, limitations: ['close against close: the two closes can be up to a few seconds apart', 'USDT converted with Coinbase USDT-USD closes'] });
  const [cb, bn, usdt] = await Promise.all([coinbaseHourly(`${base}-USD`, hours), binanceHourly(base, hours), coinbaseHourly('USDT-USD', hours)]);
  provenance.tick(`PREM:${base}:coinbase`);
  return premiumSeries(cb, (t) => (bn.get(t) ?? NaN) * (usdt.get(t) ?? NaN));
}

export async function koreaPremium(base: string, hours = 200): Promise<{ vsFx: PremiumPoint[]; vsUsdt: PremiumPoint[]; usdt: PremiumPoint[]; fxDate: string }> {
  provenance.register({ key: `PREM:${base}:korea`, source: 'Upbit candles (KRW-BASE, KRW-USDT) + Binance klines + Coinbase USDT-USD + ECB USD-KRW fix', exchange: 'Upbit / Binance / ECB', instrument: base, dataType: 'Korea premium (hourly closes)', kind: 'calculated', tsPrecision: 'min', updateFrequency: 'hourly candles, refreshed every 5 min', coverage: `last ${hours} h`, limitations: ['the ECB fix is one value per working day; weekends carry Friday\'s fix', 'against Upbit KRW-USDT the won\'s own moves cancel out, but so does any premium on USDT itself'] });
  const now = Date.now();
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const [up, upUsdt, bn, usdt, fx] = await Promise.all([upbitHourly(`KRW-${base}`, hours), upbitHourly('KRW-USDT', hours), binanceHourly(base, hours), coinbaseHourly('USDT-USD', hours), fiatHistory('KRW', day(now - (hours + 120) * HOUR), day(now))]);
  provenance.tick(`PREM:${base}:korea`);
  const usdNow = (t: number) => (bn.get(t) ?? NaN) * (usdt.get(t) ?? NaN);
  return {
    vsFx: premiumSeries(up, (t) => usdNow(t) * fixAt(fx, t)),
    vsUsdt: premiumSeries(up, (t) => (bn.get(t) ?? NaN) * (upUsdt.get(t) ?? NaN)),
    usdt: premiumSeries(upUsdt, (t) => (usdt.get(t) ?? NaN) * fixAt(fx, t)),
    fxDate: fx.length ? day(fx[fx.length - 1][0]) : '',
  };
}
