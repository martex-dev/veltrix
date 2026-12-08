/** Market functions of the spreadsheet panel. Every answer is cached, so a sheet asks each thing once per refresh. */
import { LOADING, SheetError, type Scalar, type Source, type Value } from '../quant/sheet';
import { INTERVAL_MS, klinesHistory, openInterest } from '../data/binance';
import { dvolHistory } from '../data/deribit';
import { klineSymbol } from '../data/instruments';
import { sessions } from '../data/session';
import { compile } from '../engines/formula';
import { paper } from '../paper/instance';
import { resolveSymbol } from '../workspace/commands';
import { logReturns, std } from '../quant/stats';
import { getTickers, rows } from './panels/TerminalPanels';

type Entry = { v: Value | undefined; at: number; busy: boolean };
const cache = new Map<string, Entry>();
/** counts up whenever an answer arrives */
export const sheetData = { version: 0 };

const E = (s: string) => new SheetError(s);
/** the cached answer, refreshed in the background when it is older than ttl; an old answer beats none */
function cached(key: string, ttl: number, load: () => Promise<Value>): Value {
  let e = cache.get(key);
  if (!e) {
    if (cache.size > 600) cache.delete(cache.keys().next().value!);
    cache.set(key, (e = { v: undefined, at: 0, busy: false }));
  }
  const entry = e;
  if (!entry.busy && Date.now() - entry.at > ttl) {
    entry.busy = true;
    load()
      .then((v) => (entry.v = v))
      .catch(() => (entry.v = entry.v === undefined || entry.v instanceof SheetError ? E('#N/A') : entry.v))
      .finally(() => {
        entry.at = Date.now();
        entry.busy = false;
        sheetData.version++;
      });
  }
  return entry.v === undefined ? LOADING : entry.v;
}

async function ticker(id: string): Promise<any> {
  return rows(await getTickers(), id.startsWith('BINANCEF:') ? 'perp' : 'spot').find((r) => r.id === id);
}

const FIELD: Record<string, string> = { LAST: 'last', CHG: 'chg', HIGH: 'high', LOW: 'low', VOLUME: 'volUsd', TRADES: 'trades', FUNDING: 'funding', FUNDINGHOURS: 'fundH', RANGE: 'range' };
const BDP_FIELDS = ['LAST', 'BID', 'ASK', 'SPREAD', 'CHG', 'HIGH', 'LOW', 'RANGE', 'VOLUME', 'TRADES', 'FUNDING', 'FUNDINGHOURS', 'OI', 'OIUSD', 'DELTA', 'VOL30'];
const BDH_FIELDS = ['OPEN', 'HIGH', 'LOW', 'CLOSE', 'VOLUME', 'DELTA', 'TRADES'];

const candles = new Map<string, { at: number; p: ReturnType<typeof klinesHistory> }>();
function bars(id: string, iv: string, n: number) {
  const k = `${id}|${iv}|${n}`;
  const c = candles.get(k);
  // the bar still forming changes, but a sheet does not need it more often than this
  if (c && Date.now() - c.at < 30_000) return c.p;
  const p = klinesHistory(klineSymbol(id).id, iv, n);
  candles.set(k, { at: Date.now(), p });
  if (candles.size > 100) candles.delete(candles.keys().next().value!);
  p.catch(() => candles.delete(k));
  return p;
}

const interval = (x: Scalar | undefined): string | null => {
  const s = String(x ?? '1d').toLowerCase();
  return INTERVAL_MS[s] ? s : null;
};
const count = (x: Scalar | undefined, def: number) => Math.max(1, Math.min(1000, Math.round(Number(x ?? def)) || def));

function bdp(id: string, f: string): Value {
  const s = sessions.get(id);
  if (f === 'LAST' && s?.store.length) return s.store.price[s.store.idx(s.store.length - 1)];
  if (f === 'BID' || f === 'ASK' || f === 'SPREAD') {
    if (!s?.book.ready) return E('#CLOSED!');
    const b = s.book.bestBid * s.inst.tickSize,
      k = s.book.bestAsk * s.inst.tickSize;
    return +(f === 'BID' ? b : f === 'ASK' ? k : k - b).toPrecision(12);
  }
  if (FIELD[f]) return cached(`t|${id}|${f}`, 15_000, async () => (await ticker(id))?.[FIELD[f]] ?? E('#N/A'));
  if (f === 'OI' || f === 'OIUSD') {
    if (!id.startsWith('BINANCEF:')) return E('#N/A');
    return cached(`oi|${id}|${f}`, 60_000, async () => {
      const { oi } = await openInterest(id.slice(9));
      if (f === 'OI') return oi;
      const last = (await ticker(id))?.last;
      return last ? oi * last : E('#N/A');
    });
  }
  if (f === 'DELTA')
    return cached(`d|${id}`, 60_000, async () => {
      const c = (await bars(id, '1d', 2)).at(-1);
      return c?.vb === undefined ? E('#N/A') : 2 * c.vb - c.v;
    });
  if (f === 'VOL30')
    return cached(`v30|${id}`, 600_000, async () => {
      const c = (await bars(id, '1d', 32)).slice(0, -1).map((x) => x.c);
      return c.length < 31 ? E('#N/A') : std(logReturns(c)) * Math.sqrt(365);
    });
  return E('#FIELD!');
}

export const MARKET: { fn: string; help: string }[] = [
  { fn: 'BDP', help: `BDP("BTC", "last"): one current value. Fields: ${BDP_FIELDS.join(', ').toLowerCase()}. Bid, ask and spread need a panel showing that market.` },
  { fn: 'BDH', help: `BDH("BTC", "close", "1d", 30): the last 30 bars, time and value, oldest first. Fields: ${BDH_FIELDS.join(', ').toLowerCase()}.` },
  { fn: 'HIST', help: 'HIST("BTC", "close", "1d", 30): as BDH without the time column.' },
  { fn: 'VFL', help: 'VFL("BTC", "rsi(close, 14)", "1h"): latest value of a study formula on finished bars.' },
  { fn: 'DVOL', help: 'DVOL("BTC"): Deribit 30-day implied volatility index.' },
  { fn: 'POS', help: 'POS("BTC"): size of the simulated position.' },
  { fn: 'PNL', help: 'PNL("BTC"): open profit of the simulated position.' },
  { fn: 'EQUITY', help: 'EQUITY(): value of the simulated account.' },
];
const KNOWN = new Set(MARKET.map((m) => m.fn));

export const marketSource: Source = (fn, a) => {
  if (!KNOWN.has(fn)) return undefined;
  if (fn === 'EQUITY') return paper.equity();
  if (fn === 'DVOL') {
    const c = String(a[0] ?? 'BTC').toUpperCase();
    return c === 'BTC' || c === 'ETH' ? cached(`dvol|${c}`, 300_000, async () => (await dvolHistory(c, 5)).at(-1)?.c ?? E('#N/A')) : E('#N/A');
  }
  const id = typeof a[0] === 'string' ? resolveSymbol(a[0].trim()) : null;
  if (!id) return E('#SYMBOL!');
  if (fn === 'POS') return paper.positions.get(id)?.qty ?? 0;
  if (fn === 'PNL') {
    if (!paper.positions.get(id)?.qty) return 0;
    const px = bdp(id, 'LAST');
    return typeof px === 'number' ? paper.unrealized(id, px) : px;
  }
  if (fn === 'BDP') return bdp(id, String(a[1] ?? 'LAST').toUpperCase());
  const i = interval(a[2]);
  if (!i) return E('#INTERVAL!');
  if (fn === 'VFL') {
    const src = String(a[1] ?? '');
    return cached(`f|${id}|${src}|${i}`, 60_000, async () => {
      const c = (await bars(id, i, 500)).slice(0, -1);
      try {
        const x = compile(src)({ o: c.map((k) => k.o), h: c.map((k) => k.h), l: c.map((k) => k.l), c: c.map((k) => k.c), v: c.map((k) => k.v), vb: c.map((k) => k.vb ?? NaN), t: c.map((k) => k.t) }).at(-1);
        return x !== undefined && Number.isFinite(x) ? x : E('#N/A');
      } catch {
        return E('#FORMULA!');
      }
    });
  }
  const f = String(a[1] ?? 'CLOSE').toUpperCase(),
    n = count(a[3], 20);
  if (!BDH_FIELDS.includes(f)) return E('#FIELD!');
  return cached(`h|${id}|${fn}|${f}|${i}|${n}`, 60_000, async () =>
    (await bars(id, i, n)).map((c) => {
      const v = f === 'OPEN' ? c.o : f === 'HIGH' ? c.h : f === 'LOW' ? c.l : f === 'CLOSE' ? c.c : f === 'VOLUME' ? c.v : f === 'TRADES' ? (c.trades ?? null) : c.vb === undefined ? null : 2 * c.vb - c.v;
      return fn === 'BDH' ? [c.t, v] : [v];
    }),
  );
};
