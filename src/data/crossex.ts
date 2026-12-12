/**
 * Cross-exchange perpetual derivatives snapshot: funding, open interest, mark/index, 24h volume —
 * Binance, Bybit, OKX, Bitget, Gate, Hyperliquid, dYdX, Deribit, Bitfinex (public REST; Bitfinex through the
 * local data relay, the rest CORS verified 2026-12-12).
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


export async function bitgetPerp(base: string): Promise<PerpSnapshot> {
  const s = `${base}USDT`;
  const [t, c] = await Promise.all([getJSON<any>(`https://api.bitget.com/api/v2/mix/market/ticker?symbol=${s}&productType=USDT-FUTURES`), getJSON<any>(`https://api.bitget.com/api/v2/mix/market/contracts?productType=USDT-FUTURES&symbol=${s}`)]);
  const r = t.data[0];
  const mark = +r.markPrice,
    index = +r.indexPrice;
  const intervalH = +c.data?.[0]?.fundInterval || 8;
  const hour = 3600_000;
  return { exchange: 'Bitget', symbol: s, mark, index, funding: +r.fundingRate, intervalH, nextFunding: Math.ceil(Date.now() / (intervalH * hour)) * intervalH * hour, oi: +r.holdingAmount, oiUsd: +r.holdingAmount * mark, vol24hUsd: +r.usdtVolume, basis: (mark - index) / index, ts: Date.now() };
}

export async function gatePerp(base: string): Promise<PerpSnapshot> {
  const c = `${base}_USDT`;
  const [k, t] = await Promise.all([getJSON<any>(`https://api.gateio.ws/api/v4/futures/usdt/contracts/${c}`), getJSON<any[]>(`https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=${c}`)]);
  const mark = +k.mark_price,
    index = +k.index_price;
  const oi = +k.position_size * +k.quanto_multiplier; // contracts → base units
  return { exchange: 'Gate', symbol: c, mark, index, funding: +k.funding_rate, intervalH: +k.funding_interval / 3600 || 8, nextFunding: +k.funding_next_apply * 1000, oi, oiUsd: oi * mark, vol24hUsd: +t[0]?.volume_24h_quote, basis: (mark - index) / index, ts: Date.now() };
}

let hlCache: { at: number; p: Promise<any[]> } | null = null;
/** every Hyperliquid perpetual's context in one request, shared for 10 s */
export function hyperliquidContexts(): Promise<any[]> {
  if (!hlCache || Date.now() - hlCache.at > 10_000) {
    const p = getJSON<any[]>('https://api.hyperliquid.xyz/info', { body: { type: 'metaAndAssetCtxs' } });
    hlCache = { at: Date.now(), p };
    p.catch(() => (hlCache = null));
  }
  return hlCache.p;
}

export async function hyperliquidPerp(base: string): Promise<PerpSnapshot> {
  const [meta, ctx] = await hyperliquidContexts();
  const i = meta.universe.findIndex((u: any) => u.name === base);
  if (i < 0) throw new Error(`${base} not listed`);
  const c = ctx[i];
  const mark = +c.markPx,
    index = +c.oraclePx,
    oi = +c.openInterest;
  const hour = 3600_000;
  return { exchange: 'Hyperliquid', symbol: base, mark, index, funding: +c.funding, intervalH: 1, nextFunding: Math.ceil(Date.now() / hour) * hour, oi, oiUsd: oi * mark, vol24hUsd: +c.dayNtlVlm, basis: (mark - index) / index, ts: Date.now() };
}

export async function dydxPerp(base: string): Promise<PerpSnapshot> {
  const t = `${base}-USD`;
  const m = (await getJSON<any>(`https://indexer.dydx.trade/v4/perpetualMarkets?ticker=${t}`)).markets?.[t];
  if (!m) throw new Error(`${t} not listed`);
  const index = +m.oraclePrice,
    oi = +m.openInterest;
  const hour = 3600_000;
  // the indexer publishes the oracle price only: no separate mark, so no basis
  return { exchange: 'dYdX', symbol: t, mark: index, index, funding: +m.nextFundingRate, intervalH: 1, nextFunding: Math.ceil(Date.now() / hour) * hour, oi, oiUsd: oi * index, vol24hUsd: +m.volume24H, basis: NaN, ts: Date.now() };
}

/** Deribit's BTC and ETH perpetuals are inverse: open interest is quoted in USD */
export async function deribitPerp(base: string): Promise<PerpSnapshot> {
  if (base !== 'BTC' && base !== 'ETH') throw new Error(`no inverse ${base} perpetual`);
  const r = (await getJSON<any>(`https://www.deribit.com/api/v2/public/get_book_summary_by_instrument?instrument_name=${base}-PERPETUAL`)).result[0];
  const mark = +r.mark_price,
    index = +r.estimated_delivery_price;
  return { exchange: 'Deribit', symbol: `${base}-PERPETUAL`, mark, index, funding: +r.funding_8h, intervalH: 8, nextFunding: NaN, oi: +r.open_interest / mark, oiUsd: +r.open_interest, vol24hUsd: +r.volume_usd, basis: (mark - index) / index, ts: Date.now() };
}

/** Bitfinex perpetual status (tBTCF0:USTF0): REST without CORS, through the local data relay */
export async function bitfinexPerp(base: string): Promise<PerpSnapshot> {
  const key = `t${base}F0:USTF0`;
  const [r] = await getJSON<any[][]>(`/proxy/data/bitfinex/status/deriv?keys=${key}`);
  if (!r) throw new Error(`${key} not listed`);
  const index = +r[4],
    mark = +r[15],
    oi = +r[18];
  return { exchange: 'Bitfinex', symbol: key, mark, index, funding: +r[9], intervalH: 8, nextFunding: +r[8], oi, oiUsd: oi * mark, vol24hUsd: NaN, basis: (mark - index) / index, ts: Date.now() };
}

/** every venue in the comparison, in table order */
export const PERP_VENUES: [string, (base: string) => Promise<PerpSnapshot>][] = [
  ['Binance', binancePerp],
  ['Bybit', bybitPerp],
  ['OKX', okxPerp],
  ['Bitget', bitgetPerp],
  ['Gate', gatePerp],
  ['Hyperliquid', hyperliquidPerp],
  ['dYdX', dydxPerp],
  ['Deribit', deribitPerp],
  ['Bitfinex', bitfinexPerp],
];

export async function perpComparison(base: string): Promise<{ rows: PerpSnapshot[]; errors: string[] }> {
  const key = `XEX:${base}:perps`;
  provenance.register({ key, source: 'REST (Binance, Bybit, OKX, Bitget, Gate, Hyperliquid, dYdX, Deribit, Bitfinex)', exchange: 'multi', instrument: `${base} perpetuals`, dataType: 'Funding / OI / basis comparison', kind: 'live', tsPrecision: 'ms', updateFrequency: 'polled', coverage: 'snapshot', limitations: ['funding intervals differ by venue (Hyperliquid and dYdX hourly) — compare the annualised column', 'OI contract units normalised to base asset', 'Hyperliquid and dYdX are USDC-margined, Deribit inverse (coin-margined), the rest USDT-margined', 'dYdX publishes an oracle price only, so it has no basis', 'Bitfinex funding is the rate accrued so far for the next settlement'] });
  const res = await Promise.allSettled(PERP_VENUES.map(([, f]) => f(base)));
  const rows: PerpSnapshot[] = [],
    errors: string[] = [];
  res.forEach((r, i) => (r.status === 'fulfilled' && Number.isFinite(r.value.mark) ? rows.push(r.value) : errors.push(`${PERP_VENUES[i][0]}: ${r.status === 'rejected' ? (r.reason?.message ?? r.reason) : 'no data'}`)));
  provenance.tick(key);
  return { rows, errors };
}
