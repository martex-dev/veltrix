/**
 * Live check of the venue connectors outside the app: loads each venue's instruments, opens its feed for a
 * major and reports what arrived (trades, book snapshot, diffs, marks, best bid/ask kept by a real OrderBook).
 *
 *   npx vite-node scripts/venues-live.ts [seconds] [VENUE,VENUE…]
 *
 * Venues whose REST needs the local data relay (Bitstamp, Bitfinex) are fetched directly here: Node has no CORS.
 */
import { OrderBook } from '../src/engines/orderbook';
import { createFeed } from '../src/data/feeds';
import '../src/data/venues';
import '../src/data/venues2';
import '../src/data/binance';
import { loadVenue, type Venue } from '../src/data/instruments';

import './relayShim';

const secs = +(process.argv[2] ?? 15);
const PICK: Partial<Record<Venue, string>> = { KRAKEN: 'KRAKEN:BTCUSD', BITSTAMP: 'BITSTAMP:BTCUSD', BITFINEX: 'BITFINEX:BTCUSD', HYPER: 'HYPER:BTC', BITGET: 'BITGET:BTCUSDT', UPBIT: 'UPBIT:KRW-BTC' };
const venues = (process.argv[3]?.split(',') as Venue[]) ?? (Object.keys(PICK) as Venue[]);

let failed = 0;
await Promise.all(
  venues.map(async (v) => {
    const t0 = Date.now();
    let list;
    try {
      list = await loadVenue(v);
    } catch (e: any) {
      failed++;
      return console.log(`${v}: instruments FAILED ${e.message}`);
    }
    const inst = list.find((i) => i.id === PICK[v]);
    if (!inst) {
      failed++;
      return console.log(`${v}: ${list.length} instruments, ${PICK[v]} missing`);
    }
    const book = new OrderBook(inst.tickSize);
    const c = { trades: 0, snaps: 0, diffs: 0, marks: 0, crossed: 0, back: 0, lastPx: NaN, buy: 0, sell: 0 };
    let firstTrade: any = null;
    const feed = createFeed(inst, {
      onTrade: (t) => {
        c.trades++;
        c.lastPx = t.price;
        c[t.side]++;
        firstTrade ??= t;
      },
      onSnapshot: (s) => (c.snaps++, book.loadSnapshot(s)),
      onDiff: (d) => {
        c.diffs++;
        book.apply(d);
        if (book.bestBid >= book.bestAsk) c.crossed++;
      },
      onMark: () => c.marks++,
    });
    feed.start();
    await new Promise((r) => setTimeout(r, secs * 1000));
    if (firstTrade && feed.backfill) {
      try {
        const b = await feed.backfill(firstTrade, firstTrade.ts - 5 * 60_000);
        c.back = b.length;
      } catch (e: any) {
        console.log(`${v}: backfill error ${e.message}`);
      }
    }
    feed.stop();
    const bb = book.toPrice(book.bestBid),
      ba = book.toPrice(book.bestAsk);
    const ok = c.snaps > 0 && book.ready && bb < ba && (c.trades > 0 || v === 'BITSTAMP');
    if (!ok) failed++;
    console.log(`${ok ? 'ok ' : 'BAD'} ${v.padEnd(8)} ${list.length} instr, tick ${inst.tickSize} | trades ${c.trades} (${c.buy}b/${c.sell}s, last ${c.lastPx}) | snaps ${c.snaps} diffs ${c.diffs} crossed ${c.crossed} | bid ${bb} ask ${ba} lv ${book.bids.size}/${book.asks.size} | marks ${c.marks} | backfill 5 min ${c.back} | ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }),
);
process.exit(failed ? 1 : 0);
