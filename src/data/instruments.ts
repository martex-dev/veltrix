/**
 * Unified instrument registry across venues.
 *
 *   BINANCE:BTCUSDT        Binance spot
 *   BINANCEF:BTCUSDT       Binance USD-M perpetual
 *   BYBIT:BTCUSDT          Bybit USDT linear perpetual
 *   OKX:BTC-USDT-SWAP      OKX USDT-margined swap (sizes normalised from contracts to base units)
 *   COINBASE:BTC-USD       Coinbase Exchange spot
 *   AGG:BTC                Veltrix Multibook: aggregated book + trades across the USDT perpetuals above
 *   AGGS:BTC               Veltrix Spot Multibook: Binance spot (USDT, converted to USD) + Coinbase spot (USD)
 *
 * Every size inside Veltrix is in BASE units; venue contract multipliers are applied at the connector edge.
 */
import type { Instrument } from '../core/types';
import { loadInstruments as loadBinance } from './binance';
import { getJSON } from './ws';

export type Venue = 'BINANCE' | 'BINANCEF' | 'BYBIT' | 'OKX' | 'COINBASE' | 'AGG' | 'AGGS';

export const VENUE_LABEL: Record<Venue, string> = { BINANCE: 'Binance Spot', BINANCEF: 'Binance Perp', BYBIT: 'Bybit Perp', OKX: 'OKX Swap', COINBASE: 'Coinbase Spot', AGG: 'Multibook', AGGS: 'Spot Multibook' };
export const VENUE_SHORT: Record<Venue, string> = { BINANCE: 'SPOT', BINANCEF: 'PERP', BYBIT: 'BYBIT', OKX: 'OKX', COINBASE: 'CB', AGG: 'MULTI', AGGS: 'MSPOT' };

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

/** Multibook instruments: majors available on ≥ 2 venues */
export const AGG_BASES = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'LTC', 'LINK', 'AVAX', 'ADA', 'SUI'];

/**
 * Multibook components: USDT-margined perpetuals only. Mixing USD spot (Coinbase)
 * with USDT perps crossed the aggregate book by the spot/perp basis (observed live
 * 2026-11-29), so spot venues are kept separate rather than price-adjusted.
 */
export function aggComponents(base: string): string[] {
  return [`BINANCEF:${base}USDT`, `BYBIT:${base}USDT`, `OKX:${base}-USDT-SWAP`];
}

/**
 * Spot Multibook components: Binance spot (USDT quote) + Coinbase spot (USD quote).
 * USDT prices are converted to USD with a quoted USDT-USD rate (see AggregateFeed.fx),
 * so the composite is in USD and the conversion is an explicit, displayed assumption.
 */
export function spotAggComponents(base: string): string[] {
  return [`BINANCE:${base}USDT`, `COINBASE:${base}-USD`];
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
    p = (v === 'BINANCE' ? loadBinance('spot') : v === 'BINANCEF' ? loadBinance('perp') : v === 'BYBIT' ? loadBybit() : v === 'OKX' ? loadOkx() : v === 'COINBASE' ? loadCoinbase() : v === 'AGGS' ? loadAggSpot() : loadAgg()).catch((e) => {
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
  if (v === 'AGGS') return { id: `BINANCE:${symbolOf(id)}USDT`, substituted: true };
  const base = v === 'AGG' ? symbolOf(id) : v === 'OKX' ? symbolOf(id).split('-')[0] : v === 'COINBASE' ? symbolOf(id).split('-')[0] : symbolOf(id).replace(/USDT$/, '');
  return { id: v === 'COINBASE' ? `BINANCE:${base}USDT` : `BINANCEF:${base}USDT`, substituted: true };
}
