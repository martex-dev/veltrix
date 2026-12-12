/** Market-wide public data for the Bloomberg-style screens: volume by exchange, futures curve, economic calendar. */
import { getJSON } from './ws';
import { provenance } from './provenance';
import { deribitFutures } from './deribit';
import { annualBasis } from '../engines/seasonality';
import { hyperliquidContexts } from './crossex';
import { fiatRates } from './fx';

export interface VenueVolume {
  exchange: string;
  market: string;
  type: 'spot' | 'perp';
  last: number;
  volUsd: number;
}

const KRAKEN: Record<string, string> = { BTC: 'XBT', DOGE: 'XDG' };

/** 24 h volume of one asset on each exchange (EMI). An exchange that does not list it is left out. */
export async function exchangeVolumes(base: string): Promise<{ rows: VenueVolume[]; missing: string[] }> {
  const key = `EMI:${base}`;
  provenance.register({ key, source: 'REST 24h tickers', exchange: 'multi', instrument: base, dataType: '24 h volume by exchange', kind: 'delayed', tsPrecision: 'ms', updateFrequency: 'polled 30 s', coverage: 'rolling 24 h', limitations: ['as reported by each exchange; not audited for wash trading', 'USDT counted as USD', 'Upbit converted from KRW at the ECB daily USD-KRW fix'] });
  const s = `${base}USDT`;
  const q: [string, string, 'spot' | 'perp', () => Promise<[number, number]>][] = [
    ['Binance', s, 'perp', async () => { const j = await getJSON(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`); return [+j.lastPrice, +j.quoteVolume]; }],
    ['Binance', s, 'spot', async () => { const j = await getJSON(`https://api.binance.com/api/v3/ticker/24hr?symbol=${s}`); return [+j.lastPrice, +j.quoteVolume]; }],
    ['Bybit', s, 'perp', async () => { const r = (await getJSON(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${s}`)).result.list[0]; return [+r.lastPrice, +r.turnover24h]; }],
    ['Bybit', s, 'spot', async () => { const r = (await getJSON(`https://api.bybit.com/v5/market/tickers?category=spot&symbol=${s}`)).result.list[0]; return [+r.lastPrice, +r.turnover24h]; }],
    ['OKX', `${base}-USDT-SWAP`, 'perp', async () => { const r = (await getJSON(`https://www.okx.com/api/v5/market/ticker?instId=${base}-USDT-SWAP`)).data[0]; return [+r.last, +r.volCcy24h * +r.last]; }],
    ['OKX', `${base}-USDT`, 'spot', async () => { const r = (await getJSON(`https://www.okx.com/api/v5/market/ticker?instId=${base}-USDT`)).data[0]; return [+r.last, +r.volCcy24h]; }],
    ['Coinbase', `${base}-USD`, 'spot', async () => { const j = await getJSON(`https://api.exchange.coinbase.com/products/${base}-USD/stats`); return [+j.last, +j.volume * +j.last]; }],
    ['Kraken', `${base}/USD`, 'spot', async () => { const j = await getJSON(`https://api.kraken.com/0/public/Ticker?pair=${KRAKEN[base] ?? base}USD`); const r: any = Object.values(j.result)[0]; return [+r.c[0], +r.v[1] * +r.p[1]]; }],
    ['Deribit', `${base}-PERPETUAL`, 'perp', async () => { const r = (await deribitFutures(base)).find((x: any) => x.expiry === Infinity); return [r.mark, r.volumeUsd]; }],
    ['Bitget', s, 'perp', async () => { const r = (await getJSON(`https://api.bitget.com/api/v2/mix/market/ticker?symbol=${s}&productType=USDT-FUTURES`)).data[0]; return [+r.lastPr, +r.usdtVolume]; }],
    ['Gate', `${base}_USDT`, 'perp', async () => { const r = (await getJSON(`https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=${base}_USDT`))[0]; return [+r.last, +r.volume_24h_quote]; }],
    ['Hyperliquid', base, 'perp', async () => { const [m, c] = await hyperliquidContexts(); const i = m.universe.findIndex((u: any) => u.name === base); if (i < 0) throw new Error('not listed'); return [+c[i].markPx, +c[i].dayNtlVlm]; }],
    ['Bitstamp', `${base}/USD`, 'spot', async () => { const j = await getJSON(`/proxy/data/bitstamp/ticker/${base.toLowerCase()}usd/`); return [+j.last, +j.volume * +j.last]; }],
    ['Bitfinex', `${base}/USD`, 'spot', async () => { const t = await getJSON<number[]>(`/proxy/data/bitfinex/ticker/t${base}USD`); return [t[6], t[7] * t[6]]; }],
    ['Upbit', `KRW-${base}`, 'spot', async () => { const [[r], fx] = await Promise.all([getJSON(`https://api.upbit.com/v1/ticker?markets=KRW-${base}`), fiatRates()]); return [r.trade_price / fx.rates.KRW, r.acc_trade_price_24h / fx.rates.KRW]; }],
  ];
  const res = await Promise.allSettled(q.map((x) => x[3]()));
  const rows: VenueVolume[] = [],
    missing: string[] = [];
  res.forEach((r, i) => {
    const [exchange, market, type] = q[i];
    if (r.status === 'fulfilled' && r.value[1] > 0) rows.push({ exchange, market, type, last: r.value[0], volUsd: r.value[1] });
    else missing.push(`${exchange} ${type}`);
  });
  provenance.tick(key);
  return { rows: rows.sort((a, b) => b.volUsd - a.volUsd), missing };
}

/** Deribit dated futures with their annualised basis over the index */
export async function futuresCurve(cur: string, now = Date.now()) {
  const f = await deribitFutures(cur);
  return (f as any[])
    .filter((x) => Number.isFinite(x.expiry) && x.expiry > now)
    .map((x) => ({ name: x.name as string, expiry: x.expiry as number, mark: x.mark as number, index: x.underlying as number, oiUsd: x.oi as number, volUsd: x.volumeUsd as number, basis: x.mark / x.underlying - 1, ann: annualBasis(x.mark, x.underlying, x.expiry - now) }))
    .sort((a, b) => a.expiry - b.expiry);
}

export interface EcoEvent {
  ts: number;
  title: string;
  country: string;
  impact: 'High' | 'Medium' | 'Low' | 'Holiday' | '';
  forecast: string;
  previous: string;
}
/** parse the weekly calendar export (dates carry their UTC offset); malformed rows are dropped */
export function parseEco(j: unknown): EcoEvent[] {
  if (!Array.isArray(j)) throw new Error('unexpected calendar format');
  return j
    .map((x: any) => ({ ts: Date.parse(x?.date), title: String(x?.title ?? ''), country: String(x?.country ?? ''), impact: ['High', 'Medium', 'Low', 'Holiday'].includes(x?.impact) ? x.impact : '', forecast: String(x?.forecast ?? ''), previous: String(x?.previous ?? '') }) as EcoEvent)
    .filter((x) => Number.isFinite(x.ts) && x.title)
    .sort((a, b) => a.ts - b.ts);
}
const ECO_LS = 'veltrix.eco.v1';
/** This week's economic calendar (Forex Factory's public weekly export), at most one request an hour. */
export async function ecoCalendar(): Promise<{ events: EcoEvent[]; at: number }> {
  try {
    const c = JSON.parse(localStorage.getItem(ECO_LS) ?? 'null');
    if (c && Date.now() - c.at < 3_600_000) return c;
  } catch {
    /* fetch it */
  }
  provenance.register({ key: 'ECO:week', source: 'Forex Factory weekly export (JSON)', exchange: '—', instrument: 'Macro calendar', dataType: 'Scheduled economic releases', kind: 'delayed', tsPrecision: 'min', updateFrequency: 'hourly', coverage: 'current week', limitations: ['schedule, forecasts and previous values only: actual results are not in the export', 'times may change'] });
  const r = await fetch('/proxy/news/ecocal');
  if (!r.ok) throw new Error(`calendar unavailable (HTTP ${r.status})`);
  const out = { events: parseEco(await r.json()), at: Date.now() };
  try {
    localStorage.setItem(ECO_LS, JSON.stringify(out));
  } catch {
    /* full storage: not cached */
  }
  provenance.tick('ECO:week');
  return out;
}
