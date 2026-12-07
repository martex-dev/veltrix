/**
 * Cross-exchange perpetual derivatives snapshot: funding, open interest,
 * mark/index, 24h volume — Binance, Bybit, OKX (public REST, CORS verified).
 */
import { fundingIntervals } from './binance';
import { getJSON } from './ws';
import { provenance } from './provenance';

export interface PerpSnapshot {
  exchange: string;
  symbol: string;
  mark: number;
  index: number;
  funding: number; // per interval
  intervalH: number;
  nextFunding: number;
  oi: number; // base units
  oiUsd: number;
  vol24hUsd: number;
  basis: number; // (mark-index)/index
  ts: number;
}

export async function binancePerp(base: string): Promise<PerpSnapshot> {
  const s = `${base}USDT`;
  const [p, oi, t, fund] = await Promise.all([
    getJSON<any>(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${s}`),
    getJSON<any>(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${s}`),
    getJSON<any>(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`),
    fundingIntervals().catch(() => null),
  ]);
  const mark = +p.markPrice,
    index = +p.indexPrice;
  return { exchange: 'Binance', symbol: s, mark, index, funding: +p.lastFundingRate, intervalH: fund ? (fund.get(s) ?? 8) : NaN, nextFunding: p.nextFundingTime, oi: +oi.openInterest, oiUsd: +oi.openInterest * mark, vol24hUsd: +t.quoteVolume, basis: (mark - index) / index, ts: Date.now() };
}

export async function bybitPerp(base: string): Promise<PerpSnapshot> {
  const s = `${base}USDT`;
  const j = await getJSON<any>(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${s}`);
  const r = j.result.list[0];
  const mark = +r.markPrice,
    index = +r.indexPrice;
  return { exchange: 'Bybit', symbol: s, mark, index, funding: +r.fundingRate, intervalH: +(r.fundingIntervalHour ?? 8), nextFunding: +r.nextFundingTime, oi: +r.openInterest, oiUsd: +r.openInterestValue, vol24hUsd: +r.turnover24h, basis: (mark - index) / index, ts: Date.now() };
}

export async function okxPerp(base: string): Promise<PerpSnapshot> {
  const inst = `${base}-USDT-SWAP`;
  const [f, oi, t, m, ix] = await Promise.all([
    getJSON<any>(`https://www.okx.com/api/v5/public/funding-rate?instId=${inst}`),
    getJSON<any>(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${inst}`),
    getJSON<any>(`https://www.okx.com/api/v5/market/ticker?instId=${inst}`),
    getJSON<any>(`https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=${inst}`),
    getJSON<any>(`https://www.okx.com/api/v5/market/index-tickers?instId=${base}-USDT`),
  ]);
  const mark = +m.data[0].markPx,
    index = +ix.data[0].idxPx;
  const oiCcy = +oi.data[0].oiCcy;
  const fr = f.data[0];
  const intervalH = fr.nextFundingTime && fr.fundingTime ? (+fr.nextFundingTime - +fr.fundingTime) / 3600_000 : 8;
  return { exchange: 'OKX', symbol: inst, mark, index, funding: +fr.fundingRate, intervalH: intervalH || 8, nextFunding: +fr.fundingTime, oi: oiCcy, oiUsd: oiCcy * mark, vol24hUsd: +t.data[0].volCcy24h * mark, basis: (mark - index) / index, ts: Date.now() };
}

export async function perpComparison(base: string): Promise<{ rows: PerpSnapshot[]; errors: string[] }> {
  const key = `XEX:${base}:perps`;
  provenance.register({ key, source: 'REST (Binance, Bybit, OKX)', exchange: 'multi', instrument: `${base} perpetuals`, dataType: 'Funding / OI / basis comparison', kind: 'live', tsPrecision: 'ms', updateFrequency: 'polled', coverage: 'snapshot', limitations: ['funding intervals differ by venue — compare the annualised column', 'OI contract units normalised to base asset'] });
  const res = await Promise.allSettled([binancePerp(base), bybitPerp(base), okxPerp(base)]);
  const rows: PerpSnapshot[] = [],
    errors: string[] = [];
  res.forEach((r, i) => (r.status === 'fulfilled' ? rows.push(r.value) : errors.push(`${['Binance', 'Bybit', 'OKX'][i]}: ${r.reason?.message ?? r.reason}`)));
  provenance.tick(key);
  return { rows, errors };
}
