/**
 * Unified instrument registry across venues.
 *
 *   BINANCE:BTCUSDT        Binance spot
 *   BINANCEF:BTCUSDT       Binance USD-M perpetual
 *   BYBIT:BTCUSDT          Bybit USDT linear perpetual
 *   OKX:BTC-USDT-SWAP      OKX USDT-margined swap (sizes normalised from contracts to base units)
 *   COINBASE:BTC-USD       Coinbase Exchange spot
 *   KRAKEN:BTCUSD          Kraken spot (USD)
 *   BITSTAMP:BTCUSD        Bitstamp spot (USD)
 *   BITFINEX:BTCUSD        Bitfinex spot (USD)
 *   UPBIT:KRW-BTC          Upbit spot (KRW)
 *   HYPER:BTC              Hyperliquid perpetual (USDC-margined, USD prices)
 *   BITGET:BTCUSDT         Bitget USDT perpetual
 *   AGG:BTC                Veltrix Multibook: aggregated book + trades across the USDT perpetuals above
 *   AGGS:BTC               Veltrix Spot Multibook: Binance spot (USDT, converted to USD) + the USD spot venues
 *
 * Every size inside Veltrix is in BASE units; venue contract multipliers are applied at the connector edge.
 */
import type { Instrument } from '../core/types';
import { loadInstruments as loadBinance } from './binance';
import { getJSON } from './ws';
import { sigTick, venueMeta } from './venues2';

export type Venue = 'BINANCE' | 'BINANCEF' | 'BYBIT' | 'OKX' | 'COINBASE' | 'KRAKEN' | 'BITSTAMP' | 'BITFINEX' | 'UPBIT' | 'HYPER' | 'BITGET' | 'AGG' | 'AGGS';

export const VENUE_LABEL: Record<Venue, string> = { BINANCE: 'Binance Spot', BINANCEF: 'Binance Perp', BYBIT: 'Bybit Perp', OKX: 'OKX Swap', COINBASE: 'Coinbase Spot', KRAKEN: 'Kraken Spot', BITSTAMP: 'Bitstamp Spot', BITFINEX: 'Bitfinex Spot', UPBIT: 'Upbit Spot (KRW)', HYPER: 'Hyperliquid Perp', BITGET: 'Bitget Perp', AGG: 'Multibook', AGGS: 'Spot Multibook' };
export const VENUE_SHORT: Record<Venue, string> = { BINANCE: 'SPOT', BINANCEF: 'PERP', BYBIT: 'BYBIT', OKX: 'OKX', COINBASE: 'CB', KRAKEN: 'KRAKEN', BITSTAMP: 'BSTAMP', BITFINEX: 'BFX', UPBIT: 'UPBIT', HYPER: 'HL', BITGET: 'BITGET', AGG: 'MULTI', AGGS: 'MSPOT' };
/** every venue in the order the instrument picker lists them */
export const VENUES: Venue[] = ['AGG', 'AGGS', 'BINANCEF', 'BINANCE', 'BYBIT', 'OKX', 'BITGET', 'HYPER', 'COINBASE', 'KRAKEN', 'BITSTAMP', 'BITFINEX', 'UPBIT'];

/** Multibook composites (not tradable venues) */
export function isAggregate(id: string) {
  return id.startsWith('AGG:') || id.startsWith('AGGS:');
}

export function venueOf(id: string): Venue {
  return (id.split(':')[0] as Venue) ?? 'BINANCE';
}
export function symbolOf(id: string) {
  return id.split(':')[1] ?? id;
}

const cache = new Map<Venue, Promise<Instrument[]>>();

async function loadBybit(): Promise<Instrument[]> {
  const out: Instrument[] = [];
  let cursor = '';
  for (let k = 0; k < 5; k++) {
    const j = await getJSON<any>(`https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    for (const s of j.result?.list ?? []) {
      if (s.status !== 'Trading' || s.contractType !== 'LinearPerpetual' || s.quoteCoin !== 'USDT') continue;
      out.push({ id: `BYBIT:${s.symbol}`, exchange: 'Bybit', symbol: s.symbol, base: s.baseCoin, quote: s.quoteCoin, type: 'perp', tickSize: +s.priceFilter.tickSize, lotSize: +s.lotSizeFilter.qtyStep, multiplier: 1, fundingIntervalH: s.fundingInterval ? s.fundingInterval / 60 : 8 });
    }
    cursor = j.result?.nextPageCursor ?? '';
    if (!cursor) break;
  }
  return out;
}

async function loadOkx(): Promise<Instrument[]> {
  const j = await getJSON<any>('https://www.okx.com/api/v5/public/instruments?instType=SWAP');
  return (j.data ?? [])
    .filter((s: any) => s.state === 'live' && s.ctType === 'linear' && s.settleCcy === 'USDT')
    .map((s: any) => ({ id: `OKX:${s.instId}`, exchange: 'OKX', symbol: s.instId, base: s.ctValCcy, quote: 'USDT', type: 'perp', tickSize: +s.tickSz, lotSize: +s.lotSz * +s.ctVal, multiplier: +s.ctVal }));  // OKX funding intervals differ by instrument and are not in this list
}

async function loadCoinbase(): Promise<Instrument[]> {
  const j = await getJSON<any[]>('https://api.exchange.coinbase.com/products');
  return j
    .filter((s) => s.status === 'online' && !s.trading_disabled && ['USD', 'USDT', 'USDC'].includes(s.quote_currency))
    .map((s) => ({ id: `COINBASE:${s.id}`, exchange: 'Coinbase', symbol: s.id, base: s.base_currency, quote: s.quote_currency, type: 'spot' as const, tickSize: +s.quote_increment, lotSize: +s.base_increment, multiplier: 1 }));
}

const KRAKEN_BASE: Record<string, string> = { XBT: 'BTC', XDG: 'DOGE' };

async function loadKraken(): Promise<Instrument[]> {
  const j = await getJSON<any>('https://api.kraken.com/0/public/AssetPairs');
  const out: Instrument[] = [];
  for (const [key, p] of Object.entries<any>(j.result ?? {})) {
    if (p.status !== 'online' || !p.wsname || key.endsWith('.d')) continue;
    const [b0, q] = String(p.wsname).split('/');
    if (q !== 'USD') continue;
    const base = KRAKEN_BASE[b0] ?? b0;
    const id = `KRAKEN:${base}USD`;
    venueMeta.set(id, { wsSymbol: `${base}/USD`, priceDec: p.pair_decimals, qtyDec: p.lot_decimals, restPair: p.altname });
    out.push({ id, exchange: 'Kraken', symbol: `${base}USD`, base, quote: 'USD', type: 'spot', tickSize: +p.tick_size || 10 ** -p.pair_decimals, lotSize: 10 ** -p.lot_decimals, multiplier: 1 });
  }
  return out;
}

async function loadBitstamp(): Promise<Instrument[]> {
  const j = await getJSON<any[]>('/proxy/data/bitstamp/trading-pairs-info/');
  return j
    .filter((p) => p.trading === 'Enabled' && String(p.name).endsWith('/USD'))
    .map((p) => {
      const base = String(p.name).split('/')[0];
      return { id: `BITSTAMP:${base}USD`, exchange: 'Bitstamp', symbol: p.url_symbol.toUpperCase(), base, quote: 'USD', type: 'spot' as const, tickSize: 10 ** -p.counter_decimals, lotSize: 10 ** -p.base_decimals, multiplier: 1 };
    });
}

async function loadBitfinex(): Promise<Instrument[]> {
  // pairs plus a price for each: Bitfinex prices have 5 significant digits, so the step depends on the price
  const [pairs, tick] = await Promise.all([getJSON<string[][]>('/proxy/data/bitfinex/conf/pub:list:pair:exchange'), getJSON<any[][]>('/proxy/data/bitfinex/tickers?symbols=ALL')]);
  const last = new Map(tick.filter((t) => typeof t[0] === 'string' && t[0].startsWith('t')).map((t) => [t[0] as string, +t[7]]));
  const out: Instrument[] = [];
  for (const p of pairs[0] ?? []) {
    const m = /^(.+?):?USD$/.exec(p);
    if (!m || p.endsWith('F0') || p.includes('TEST')) continue;
    const base = m[1] === 'UST' ? 'USDT' : m[1];
    const wsSymbol = `t${p}`;
    const px = last.get(wsSymbol);
    if (!(px! > 0)) continue;
    const id = `BITFINEX:${base}USD`;
    venueMeta.set(id, { wsSymbol });
    out.push({ id, exchange: 'Bitfinex', symbol: `${base}USD`, base, quote: 'USD', type: 'spot', tickSize: sigTick(px!, 5), lotSize: 1e-8, multiplier: 1 });
  }
  return out;
}

async function loadHyperliquid(): Promise<Instrument[]> {
  const [meta, ctx] = await getJSON<any[]>('https://api.hyperliquid.xyz/info', { body: { type: 'metaAndAssetCtxs' } });
  const out: Instrument[] = [];
  meta.universe.forEach((u: any, i: number) => {
    const px = +ctx[i]?.markPx;
    if (u.isDelisted || !(px > 0)) return;
    // 5 significant digits, and never more than 6 − szDecimals decimals
    const tick = Math.max(sigTick(px, 5), 10 ** -(6 - u.szDecimals));
    out.push({ id: `HYPER:${u.name}`, exchange: 'Hyperliquid', symbol: u.name, base: u.name, quote: 'USDC', type: 'perp', tickSize: tick, lotSize: 10 ** -u.szDecimals, multiplier: 1, fundingIntervalH: 1 });
  });
  return out;
}

async function loadBitget(): Promise<Instrument[]> {
  const j = await getJSON<any>('https://api.bitget.com/api/v2/mix/market/contracts?productType=USDT-FUTURES');
  return (j.data ?? [])
    .filter((s: any) => s.symbolStatus === 'normal' && s.symbolType === 'perpetual' && s.quoteCoin === 'USDT')
    .map((s: any) => ({ id: `BITGET:${s.symbol}`, exchange: 'Bitget', symbol: s.symbol, base: s.baseCoin, quote: 'USDT', type: 'perp' as const, tickSize: +s.priceEndStep * 10 ** -s.pricePlace, lotSize: +s.sizeMultiplier, multiplier: 1, fundingIntervalH: +s.fundInterval || 8 }));
}

async function loadUpbit(): Promise<Instrument[]> {
  const m = (await getJSON<any[]>('https://api.upbit.com/v1/market/all?isDetails=false')).filter((x) => String(x.market).startsWith('KRW-'));
  // the step depends on the price band; a step finer than the exchange's own is harmless, a coarser one is not
  const px = new Map<string, number>();
  for (let i = 0; i < m.length; i += 100) {
    const t = await getJSON<any[]>(`https://api.upbit.com/v1/ticker?markets=${m.slice(i, i + 100).map((x) => x.market).join(',')}`);
    for (const r of t) px.set(r.market, +r.trade_price);
  }
  return m
    .filter((x) => px.get(x.market)! > 0)
    .map((x) => {
      const base = String(x.market).slice(4);
      return { id: `UPBIT:${x.market}`, exchange: 'Upbit', symbol: x.market, base, quote: 'KRW', type: 'spot' as const, tickSize: Math.min(sigTick(px.get(x.market)!, 5), 1000), lotSize: 1e-8, multiplier: 1 };
    });
}

/** Multibook instruments: majors available on ≥ 2 venues */
export const AGG_BASES = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'LTC', 'LINK', 'AVAX', 'ADA', 'SUI'];

/**
 * Multibook components: USDT-margined perpetuals only. Mixing USD spot (Coinbase)
 * with USDT perps crossed the aggregate book by the spot/perp basis (observed live
 * 2026-11-29), so spot venues are kept separate rather than price-adjusted.
 */
export function aggComponents(base: string): string[] {
  return [`BINANCEF:${base}USDT`, `BYBIT:${base}USDT`, `OKX:${base}-USDT-SWAP`, `BITGET:${base}USDT`];
}

/**
 * Spot Multibook components: Binance spot (USDT quote) + the USD spot venues (Coinbase, Kraken, Bitstamp, Bitfinex).
 * USDT prices are converted to USD with a quoted USDT-USD rate (see AggregateFeed.fx),
 * so the composite is in USD and the conversion is an explicit, displayed assumption.
 */
export function spotAggComponents(base: string): string[] {
  return [`BINANCE:${base}USDT`, `COINBASE:${base}-USD`, `KRAKEN:${base}USD`, `BITSTAMP:${base}USD`, `BITFINEX:${base}USD`];
}
export const SPOT_AGG_BASES = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'LTC', 'LINK', 'AVAX', 'ADA', 'SUI'];

async function loadAgg(): Promise<Instrument[]> {
  return AGG_BASES.map((b) => ({ id: `AGG:${b}`, exchange: 'Veltrix Multibook', symbol: b, base: b, quote: 'USD*', type: 'index' as const, tickSize: NaN, lotSize: NaN, multiplier: 1 }));
}
async function loadAggSpot(): Promise<Instrument[]> {
  return SPOT_AGG_BASES.map((b) => ({ id: `AGGS:${b}`, exchange: 'Veltrix Spot Multibook', symbol: b, base: b, quote: 'USD', type: 'index' as const, tickSize: NaN, lotSize: NaN, multiplier: 1 }));
}

export function loadVenue(v: Venue): Promise<Instrument[]> {
  let p = cache.get(v);
  if (!p) {
    const load: Record<Venue, () => Promise<Instrument[]>> = { BINANCE: () => loadBinance('spot'), BINANCEF: () => loadBinance('perp'), BYBIT: loadBybit, OKX: loadOkx, COINBASE: loadCoinbase, KRAKEN: loadKraken, BITSTAMP: loadBitstamp, BITFINEX: loadBitfinex, UPBIT: loadUpbit, HYPER: loadHyperliquid, BITGET: loadBitget, AGG: loadAgg, AGGS: loadAggSpot };
    p = (load[v] ?? loadAgg)().catch((e) => {
      cache.delete(v);
      throw e;
    });
    cache.set(v, p);
  }
  return p;
}

export async function getInstrument(id: string): Promise<Instrument> {
  const v = venueOf(id);
  if (v === 'AGG' || v === 'AGGS') {
    // bucket = coarsest component tick so every venue level maps to exactly one bucket
    const comps = await Promise.allSettled((v === 'AGGS' ? spotAggComponents : aggComponents)(symbolOf(id)).map((c) => getInstrument(c)));
    const ok = comps.filter((c): c is PromiseFulfilledResult<Instrument> => c.status === 'fulfilled').map((c) => c.value);
    if (!ok.length) throw new Error(`no venue lists ${symbolOf(id)}`);
    return { id, exchange: v === 'AGGS' ? 'Veltrix Spot Multibook' : 'Veltrix Multibook', symbol: symbolOf(id), base: symbolOf(id), quote: v === 'AGGS' ? 'USD' : 'USD*', type: 'index', tickSize: Math.max(...ok.map((i) => i.tickSize)), lotSize: Math.min(...ok.map((i) => i.lotSize)), multiplier: 1 };
  }
  const list = await loadVenue(v);
  const i = list.find((x) => x.id === id);
  if (!i) throw new Error(`unknown instrument ${id}`);
  return i;
}

/**
 * Candle data (klines with taker-buy volume) is sourced from Binance. For other
 * venues the chart/quant panels use the Binance market of the same base and say so.
 */
export function klineSymbol(id: string): { id: string; substituted: boolean } {
  const v = venueOf(id);
  if (v === 'BINANCE' || v === 'BINANCEF') return { id, substituted: false };
  const spot = v === 'AGGS' || v === 'COINBASE' || v === 'KRAKEN' || v === 'BITSTAMP' || v === 'BITFINEX' || v === 'UPBIT';
  return { id: spot ? `BINANCE:${baseOf(id)}USDT` : `BINANCEF:${baseOf(id)}USDT`, substituted: true };
}

/** base asset of any instrument id, from the id alone */
export function baseOf(id: string): string {
  const v = venueOf(id),
    s = symbolOf(id);
  if (v === 'AGG' || v === 'AGGS' || v === 'HYPER') return s;
  if (v === 'OKX' || v === 'COINBASE') return s.split('-')[0];
  if (v === 'UPBIT') return s.split('-')[1] ?? s;
  if (v === 'KRAKEN' || v === 'BITSTAMP' || v === 'BITFINEX') return s.replace(/USD$/, '');
  return s.replace(/USDT$/, '');
}
