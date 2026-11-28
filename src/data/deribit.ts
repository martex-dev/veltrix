/**
 * Deribit public API — options chain, options trades (flow), DVOL index.
 * Deribit option prices are quoted in the underlying (BTC/ETH); premium USD
 * = price × index. `underlying_price` is the forward/futures price for the
 * option's expiry, which is what Black-76 needs.
 */
import type { OptionQuote, OptionTrade } from '../options/analytics';
import { provenance } from './provenance';
import { getJSON, ReconnectingWS } from './ws';

const API = 'https://www.deribit.com/api/v2/public';

export function parseOptionName(name: string) {
  // BTC-26MAR27-40000-C
  const [cur, d, k, t] = name.split('-');
  const months: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  const m = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(d);
  if (!m) return null;
  // Deribit expiries settle 08:00 UTC
  const expiry = Date.UTC(2000 + +m[3], months[m[2]], +m[1], 8, 0, 0);
  return { currency: cur, expiry, strike: +k, type: t as 'C' | 'P' };
}

export async function optionChain(currency: 'BTC' | 'ETH' | 'SOL' = 'BTC'): Promise<OptionQuote[]> {
  const key = `DERIBIT:${currency}:options`;
  provenance.register({ key, source: 'REST get_book_summary_by_currency', exchange: 'Deribit', instrument: `${currency} options`, dataType: 'Options chain (bid/ask/mark, mark IV, OI, volume)', kind: 'live', tsPrecision: 'ms', updateFrequency: 'polled (default 30 s)', coverage: 'current snapshot only — no free historical chains', limitations: ['Greeks are CALCULATED by Veltrix (Black-76 on mark IV, r=0)', 'OI is exchange-wide; long/short split by participant type is not published'] });
  const j = await getJSON<any>(`${API}/get_book_summary_by_currency?currency=${currency}&kind=option`);
  provenance.tick(key);
  const out: OptionQuote[] = [];
  for (const r of j.result ?? []) {
    const p = parseOptionName(r.instrument_name);
    if (!p) continue;
    const idx = r.estimated_delivery_price ?? r.underlying_price;
    out.push({ name: r.instrument_name, expiry: p.expiry, strike: p.strike, type: p.type, bid: r.bid_price ?? NaN, ask: r.ask_price ?? NaN, mark: r.mark_price, markIv: (r.mark_iv ?? NaN) / 100, oi: r.open_interest ?? 0, volume: r.volume ?? 0, volumeUsd: r.volume_usd, underlying: r.underlying_price, index: idx, last: r.last ?? undefined });
  }
  return out;
}

export async function recentOptionTrades(currency = 'BTC', count = 1000): Promise<OptionTrade[]> {
  const j = await getJSON<any>(`${API}/get_last_trades_by_currency?currency=${currency}&kind=option&count=${count}&sorting=desc`);
  return (j.result?.trades ?? []).map(mapTrade).filter(Boolean).reverse() as OptionTrade[];
}

function mapTrade(t: any): OptionTrade | null {
  const p = parseOptionName(t.instrument_name);
  if (!p) return null;
  return { ts: t.timestamp, name: t.instrument_name, expiry: p.expiry, strike: p.strike, type: p.type, direction: t.direction, size: t.amount, price: t.price, iv: (t.iv ?? NaN) / 100, index: t.index_price, block: !!t.block_trade_id, premiumUsd: t.price * t.amount * t.index_price };
}

/** live options trades via JSON-RPC subscription */
export function optionTradeStream(currency: string, onTrade: (t: OptionTrade) => void) {
  const key = `DERIBIT:${currency}:optflow`;
  provenance.register({ key, source: 'WebSocket trades.option.<cur>.100ms', exchange: 'Deribit', instrument: `${currency} options`, dataType: 'Options trades (taker direction, IV, block flag)', kind: 'live', tsPrecision: 'ms', updateFrequency: 'push, 100 ms batches', coverage: 'live + last 1000 via REST', limitations: ['taker direction is exchange-reported; open/close status is NOT published', 'directional labels are Veltrix ESTIMATES'] });
  const ws = new ReconnectingWS({
    urls: ['wss://www.deribit.com/ws/api/v2'],
    staleMs: 90_000,
    onOpen: (s) => {
      s.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'public/subscribe', params: { channels: [`trades.option.${currency}.100ms`] } }));
      s.send(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'public/set_heartbeat', params: { interval: 30 } }));
    },
    onMessage: (m, recv) => {
      if (m.method === 'heartbeat' && m.params?.type === 'test_request') {
        ws.send({ jsonrpc: '2.0', id: 9, method: 'public/test', params: {} });
        return;
      }
      if (m.method !== 'subscription') return;
      provenance.tick(key, recv);
      for (const t of m.params?.data ?? []) {
        const x = mapTrade(t);
        if (x) onTrade(x);
      }
    },
  });
  ws.connect();
  return () => ws.close();
}

/** DVOL implied-volatility index history (for IV rank / percentile) */
export async function dvolHistory(currency = 'BTC', days = 365, resolution = '1D') {
  const end = Date.now(),
    start = end - days * 86400_000;
  const j = await getJSON<any>(`${API}/get_volatility_index_data?currency=${currency}&start_timestamp=${start}&end_timestamp=${end}&resolution=${resolution === '1D' ? 86400 : 3600}`);
  provenance.register({ key: `DERIBIT:${currency}:dvol`, source: 'REST get_volatility_index_data', exchange: 'Deribit', instrument: `${currency} DVOL`, dataType: '30-day implied volatility index', kind: 'historical', tsPrecision: 'ms', updateFrequency: 'on demand', coverage: `${days}d`, limitations: [], status: 'ok' });
  return (j.result?.data ?? []).map((r: number[]) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
}

export async function deribitIndex(currency = 'btc') {
  const j = await getJSON<any>(`${API}/get_index_price?index_name=${currency.toLowerCase()}_usd`);
  return j.result.index_price as number;
}

export async function deribitFutures(currency = 'BTC') {
  const j = await getJSON<any>(`${API}/get_book_summary_by_currency?currency=${currency}&kind=future`);
  return (j.result ?? []).map((r: any) => ({ name: r.instrument_name, mark: r.mark_price, underlying: r.estimated_delivery_price, oi: r.open_interest, volumeUsd: r.volume_usd, funding8h: r.funding_8h, expiry: r.instrument_name.endsWith('PERPETUAL') ? Infinity : parseOptionName(r.instrument_name + '-0-C')?.expiry ?? NaN }));
}
