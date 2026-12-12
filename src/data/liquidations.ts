/**
 * Market-wide liquidations from every venue that publishes them for all its contracts at once:
 *  - Binance USD-M `!forceOrder@arr` — at most one per symbol per second (a sample: a lower bound);
 *  - OKX `liquidation-orders` for all swaps — sizes in contracts, converted with each contract's value;
 *  - Bitfinex `liq:global` — every derivative position taken over by the liquidation engine.
 * Bybit publishes liquidations per instrument only (its own feed, in the session). Hyperliquid, Bitget, Gate and
 * dYdX publish no public liquidation stream. Every event is normalised to base + 'USDT' so one contract can be
 * followed across venues.
 */
import { allLiquidations, parseForceOrder, type Liquidation } from './binance';
import { loadVenue } from './instruments';
import { provenance } from './provenance';
import { ReconnectingWS } from './ws';

export type VenueLiq = Liquidation & { venue: 'Binance' | 'OKX' | 'Bitfinex'; base: string };

/** OKX liquidation-orders push → liquidations (sz in contracts × contract value = base units) */
export function parseOkxLiq(m: any, ctVal: (instId: string) => number): VenueLiq[] {
  const out: VenueLiq[] = [];
  for (const d of m?.data ?? []) {
    const base = String(d.instId).split('-')[0];
    const cv = ctVal(d.instId);
    if (!(cv > 0)) continue;
    for (const x of d.details ?? []) out.push({ venue: 'OKX', base, symbol: `${base}USDT`, ts: +x.ts, side: x.side === 'sell' ? 'sell' : 'buy', price: +x.bkPx, size: +x.sz * cv });
  }
  return out;
}

/**
 * Bitfinex liq:global entry: ['pos', id, mts, null, symbol, amount, basePrice, null, isMatch, isMarketSold, null, priceAcquired].
 * amount > 0 = a long position (closed by selling). Only the entry that reports the position closed (isMatch 1,
 * the one observed live 2026-12-12) is counted, so a position is never counted twice.
 */
export function parseBitfinexLiq(e: any[]): VenueLiq | null {
  if (!Array.isArray(e) || e[0] !== 'pos' || e[8] !== 1) return null;
  const sym = String(e[4]);
  const m = /^t(.+?)F0:/.exec(sym);
  if (!m) return null;
  const amt = +e[5];
  const price = +e[11] || +e[6];
  if (!(price > 0) || !amt) return null;
  return { venue: 'Bitfinex', base: m[1], symbol: `${m[1]}USDT`, ts: +e[2], side: amt > 0 ? 'sell' : 'buy', price, size: Math.abs(amt) };
}

/** start every market-wide stream; returns a stop function */
export function allVenueLiquidations(onLiq: (l: VenueLiq) => void): () => void {
  const stops: (() => void)[] = [];
  stops.push(allLiquidations((l) => onLiq({ ...l, venue: 'Binance', base: l.symbol.replace(/USDT$|USDC$/, '') })));

  // OKX: all swaps; contract values come from the instrument list
  provenance.register({ key: 'OKX:*:liq', source: 'WebSocket liquidation-orders (instType SWAP)', exchange: 'OKX', instrument: 'ALL swaps', dataType: 'Liquidations (all swaps)', kind: 'live', tsPrecision: 'ms', updateFrequency: 'push', coverage: 'live only', limitations: ['completeness not documented by the exchange', 'price is the bankruptcy price', 'USDT swaps only (inverse swaps skipped)'] });
  const ct = new Map<string, number>();
  loadVenue('OKX')
    .then((list) => list.forEach((i) => ct.set(i.symbol, i.multiplier)))
    .catch(() => provenance.status('OKX:*:liq', 'degraded'));
  const okx = new ReconnectingWS({
    urls: ['wss://ws.okx.com:443/ws/v5/public', 'wss://wsaws.okx.com:8443/ws/v5/public'],
    staleMs: 90_000,
    onOpen: (raw) => raw.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] })),
    onMessage: (m, recv) => {
      if (m.arg?.channel !== 'liquidation-orders' || !m.data) return;
      provenance.tick('OKX:*:liq', recv);
      for (const l of parseOkxLiq(m, (id) => ct.get(id) ?? NaN)) onLiq(l);
    },
  });
  okx.connect();
  stops.push(() => okx.close());

  // Bitfinex: every derivative liquidation
  provenance.register({ key: 'BITFINEX:*:liq', source: 'WebSocket status liq:global', exchange: 'Bitfinex', instrument: 'ALL derivatives', dataType: 'Liquidations (all perpetuals)', kind: 'live', tsPrecision: 'ms', updateFrequency: 'push', coverage: 'live only', limitations: ['counted when the liquidated position is closed (matched)', 'liquidations on Bitfinex are rare'] });
  let chan = -1;
  const bfx = new ReconnectingWS({
    urls: ['wss://api-pub.bitfinex.com/ws/2'],
    staleMs: 60_000,
    onOpen: (raw) => raw.send(JSON.stringify({ event: 'subscribe', channel: 'status', key: 'liq:global' })),
    onMessage: (m, recv) => {
      if (!Array.isArray(m)) {
        if (m.event === 'subscribed' && m.key === 'liq:global') chan = m.chanId;
        return;
      }
      if (m[0] !== chan || m[1] === 'hb' || !Array.isArray(m[1])) return;
      provenance.tick('BITFINEX:*:liq', recv);
      // the first message after subscribing holds recent ones; later ones a single entry
      const rows = Array.isArray(m[1][0]) ? m[1] : [m[1]];
      for (const e of rows) {
        const l = parseBitfinexLiq(e);
        if (l) onLiq(l);
      }
    },
  });
  bfx.connect();
  stops.push(() => bfx.close());
  return () => stops.forEach((f) => f());
}

export { parseForceOrder };
