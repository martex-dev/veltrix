/**
 * Conversion rates for comparing venues quoted in different currencies.
 *  - USDT-USD: mid of the Coinbase USDT-USD book (live, polled at most every 15 s).
 *  - USD-KRW and other fiat: the ECB reference rates published by Frankfurter (api.frankfurter.dev; one fix a working
 *    day, no key; the old api.frankfurter.app address redirects without a CORS header, so pages cannot follow it).
 * Every consumer shows which rate it used: a fiat reference rate is a daily fix, not a live quote.
 */
import { getJSON } from './ws';
import { provenance } from './provenance';

let usdt: { at: number; p: Promise<number> } | null = null;
/** USDT priced in USD (≈ 0.999), shared for 15 s */
export function usdtUsd(): Promise<number> {
  if (!usdt || Date.now() - usdt.at > 15_000) {
    provenance.register({ key: 'FX:USDT-USD', source: 'Coinbase Exchange REST /products/USDT-USD/ticker', exchange: 'Coinbase', instrument: 'USDT-USD', dataType: 'FX rate (USDT → USD)', kind: 'live', tsPrecision: 's', updateFrequency: '15 s poll', coverage: 'current', limitations: ['mid of one book, not an index'] });
    const p = getJSON<any>('https://api.exchange.coinbase.com/products/USDT-USD/ticker', { timeoutMs: 8000, retries: 1 }).then((j) => {
      const r = (+j.bid + +j.ask) / 2;
      if (!(r > 0.5 && r < 1.5)) throw new Error(`implausible USDT-USD rate ${r}`);
      provenance.tick('FX:USDT-USD');
      return r;
    });
    usdt = { at: Date.now(), p };
    p.catch(() => (usdt = null));
  }
  return usdt.p;
}

let fiat: { at: number; p: Promise<{ date: string; rates: Record<string, number> }> } | null = null;
/** ECB reference rates against the dollar (KRW, EUR, JPY …), shared for an hour */
export function fiatRates(): Promise<{ date: string; rates: Record<string, number> }> {
  if (!fiat || Date.now() - fiat.at > 3_600_000) {
    provenance.register({ key: 'FX:fiat', source: 'Frankfurter (ECB reference rates)', exchange: 'ECB', instrument: 'USD fiat crosses', dataType: 'FX reference rates', kind: 'delayed', tsPrecision: 'day', updateFrequency: 'one fix per working day (≈16:00 CET)', coverage: 'latest fix', limitations: ['a daily reference fix, not a live quote: intraday moves of the currency are not in it'] });
    const p = getJSON<any>('https://api.frankfurter.dev/v1/latest?base=USD', { timeoutMs: 10_000, retries: 1 }).then((j) => {
      if (!j?.rates?.KRW) throw new Error('no KRW rate');
      provenance.tick('FX:fiat');
      return { date: String(j.date), rates: j.rates as Record<string, number> };
    });
    fiat = { at: Date.now(), p };
    p.catch(() => (fiat = null));
  }
  return fiat.p;
}

/** daily USD → currency fixes between two dates (yyyy-mm-dd), as [ms at 00:00 UTC, rate] ascending */
export async function fiatHistory(cur: string, from: string, to: string): Promise<[number, number][]> {
  const j = await getJSON<any>(`https://api.frankfurter.dev/v1/${from}..${to}?base=USD&symbols=${cur}`, { timeoutMs: 12_000 });
  return Object.entries<any>(j.rates ?? {})
    .map(([d, r]) => [Date.parse(d + 'T00:00:00Z'), +r[cur]] as [number, number])
    .filter(([t, r]) => Number.isFinite(t) && r > 0)
    .sort((a, b) => a[0] - b[0]);
}

/** price multiplier from a quote currency to USD; NaN when the rate is not known */
export function toUsdFactor(quote: string, fx: { usdt: number; krw: number }): number {
  if (quote === 'USD' || quote === 'USDC' || quote === 'USD*') return 1;
  if (quote === 'USDT') return fx.usdt;
  if (quote === 'KRW') return fx.krw > 0 ? 1 / fx.krw : NaN;
  return NaN;
}

/** the latest fix at or before t (fixes ascending); weekends and holidays carry the last fix */
export function fixAt(fixes: [number, number][], t: number): number {
  let lo = 0,
    hi = fixes.length - 1,
    ans = NaN;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (fixes[m][0] <= t) {
      ans = fixes[m][1];
      lo = m + 1;
    } else hi = m - 1;
  }
  return ans;
}
