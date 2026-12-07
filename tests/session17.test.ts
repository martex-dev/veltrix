/** Ladder clicks, saved runs, CSV export, held sessions, recorder failures, venue share, paper account, liquidations, funding. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ladderOrder, ordersInRow } from '../src/engines/ladder';
import { DomEngine } from '../src/engines/dom';
import { OrderBook } from '../src/engines/orderbook';
import { packRuns, unpackRuns, nextRunName } from '../src/quant/savedRuns';
import { candlesCsv } from '../src/quant/csv';
import { SessionKeeper } from '../src/data/keepOpen';
import { Recorder } from '../src/data/recorder';
import { venueShare } from '../src/data/aggregate';
import { PaperEngine } from '../src/paper/engine';
import { parseForceOrder } from '../src/data/binance';
import { liquidationTotals } from '../src/engines/derivStats';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('DOM clicks', () => {
  it('one tick per row: limits on the passive side, stops on the other', () => {
    // bid 100, ask 101
    expect(ladderOrder('buy', 100, 1, 100, 101)).toEqual({ side: 'buy', type: 'limit', pi: 100 });
    expect(ladderOrder('buy', 101, 1, 100, 101)).toEqual({ side: 'buy', type: 'stop', pi: 101 });
    expect(ladderOrder('sell', 101, 1, 100, 101)).toEqual({ side: 'sell', type: 'limit', pi: 101 });
    expect(ladderOrder('sell', 100, 1, 100, 101)).toEqual({ side: 'sell', type: 'stop', pi: 100 });
    expect(ladderOrder('buy', 99, 1, 100, 101, 2)!.pi).toBe(97);
    expect(ladderOrder('sell', 105, 1, 100, 101, 2)!.pi).toBe(107);
    expect(ladderOrder('buy', 99, 1, -Infinity, Infinity)).toBeNull();
  });

  it('compressed rows: a limit never crosses the spread, wherever the spread falls inside the row', () => {
    for (let bid = 100; bid < 120; bid++)
      for (const spread of [1, 3, 12]) {
        const ask = bid + spread;
        for (let row = 80; row < 150; row += 10)
          for (const side of ['buy', 'sell'] as const) {
            const o = ladderOrder(side, row, 10, bid, ask)!;
            if (o.type === 'limit') side === 'buy' ? expect(o.pi).toBeLessThan(ask) : expect(o.pi).toBeGreaterThan(bid);
            else side === 'buy' ? expect(o.pi).toBeGreaterThanOrEqual(ask) : expect(o.pi).toBeLessThanOrEqual(bid);
          }
      }
    // the row that contains the best ask above the bid sells at a limit (it used to place a stop)
    expect(ladderOrder('sell', 100, 10, 103, 104)).toEqual({ side: 'sell', type: 'limit', pi: 104 });
  });

  it('cancelling a row touches only the orders inside it', () => {
    const orders = [{ price: 99.9 }, { price: 100 }, { price: 100.9 }, { price: 101 }, { stopPx: 100.5 }, {}];
    expect(ordersInRow(orders, 0.1, 1000, 10)).toEqual([{ price: 100 }, { price: 100.9 }, { stopPx: 100.5 }]);
    expect(ordersInRow(orders, 0.1, 1000, 1)).toEqual([{ price: 100 }]);
  });
});

describe('DOM pulling and stacking', () => {
  const mk = () => new DomEngine({ compensateTrades: true });
  const lvl = (prev: number, next: number) => ({ pi: 100, side: 1 as const, prev, next });

  it('a decrease that follows a trade is a fill, the rest a pull', () => {
    const d = mk();
    d.onTrade(1000, 100, 3, -1);
    expect(d.onLevel(lvl(10, 5), 1050)).toBe(3);
    expect(d.pullStackAt(100, 1)).toBe(-2);
  });

  it('a trade whose level was refilled does not explain a cancellation seconds later', () => {
    const d = mk();
    d.onTrade(1000, 100, 3, -1);
    expect(d.onLevel(lvl(10, 4), 9000)).toBe(0);
    expect(d.pullStackAt(100, 1)).toBe(-6);
  });

  it('nor does an old trade count again when a new one arrives', () => {
    const d = mk();
    d.onTrade(1000, 100, 50, -1);
    d.onTrade(9000, 100, 1, -1);
    expect(d.onLevel(lvl(60, 20), 9050)).toBe(1);
  });
});

describe('saved backtest runs', () => {
  const run = (o: any = {}) => ({ id: 'r', name: 'EMA v1', ts: 1, symbol: 'X', interval: '1h', strategy: 'EMA', params: { a: 1 }, cfg: {}, metrics: { sharpe: 1.5, profitFactor: Infinity }, stats: { n: 3, avgLoss: NaN, worst: -Infinity }, ...o }) as any;

  it('survive storage exactly, including infinite and unknown values', () => {
    const r = run({ setup: { strat: 'ema', bars: 500, useFunding: true, formulas: { entry: 'c > ema(c,20)' } } });
    expect(unpackRuns(packRuns([r]))).toEqual([r]);
  });

  it('files of older versions (null for infinite) and damaged files do not break the table', () => {
    const [r] = unpackRuns(JSON.stringify([run(), { name: 'x' }, null, 4]));
    expect((r.metrics as any).profitFactor).toBeNaN(); // unknown, formats as "—" instead of crashing
    for (const bad of [null, '', 'nonsense', '{}', '5']) expect(unpackRuns(bad)).toEqual([]);
  });

  it('a new run never takes the name of an existing one', () => {
    expect(nextRunName([], 'EMA')).toBe('EMA v1');
    expect(nextRunName([run({ name: 'EMA v3' }), run({ name: 'EMA v1' }), run({ name: 'RSI v9', strategy: 'RSI' }), run({ name: 'my favourite' })], 'EMA')).toBe('EMA v4');
  });
});

describe('CSV export', () => {
  it('UTC times, full precision, empty for unknown', () => {
    expect(candlesCsv([{ t: Date.UTC(2026, 0, 2, 3, 4), o: 1.5, h: 2, l: 0.00001234, c: 1, v: 10, vb: 4 }, { t: Date.UTC(2026, 0, 2, 3, 5), o: 1, h: 1, l: 1, c: 1, v: NaN }])).toBe(
      'time,open,high,low,close,volume,taker_buy_volume\n2026-01-02T03:04:00.000Z,1.5,2,0.00001234,1,10,4\n2026-01-02T03:05:00.000Z,1,1,1,1,,\n',
    );
  });
});

describe('instruments held open for orders, positions and alerts', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  it('acquired once, released once, and a failure is retried after a minute', async () => {
    const log: string[] = [];
    let fail = false,
      now = 0;
    const k = new SessionKeeper({ acquire: async (id) => (log.push('+' + id), fail && Promise.reject(new Error('x'))), release: (id) => void log.push('-' + id) }, () => now);
    k.sync(new Set(['A']));
    k.sync(new Set(['A']));
    await tick();
    k.sync(new Set(['A']));
    expect(log).toEqual(['+A']);
    k.sync(new Set());
    k.sync(new Set());
    expect(log).toEqual(['+A', '-A']);
    fail = true;
    k.sync(new Set(['B']));
    await tick();
    now = 59_000;
    k.sync(new Set(['B']));
    expect(log).toEqual(['+A', '-A', '+B']);
    fail = false;
    now = 61_000;
    k.sync(new Set(['B']));
    await tick();
    expect(k.ids).toEqual(['B']);
  });

  it('no longer wanted by the time it connected: released again', async () => {
    const log: string[] = [];
    const k = new SessionKeeper({ acquire: async (id) => void log.push('+' + id), release: (id) => void log.push('-' + id) });
    k.sync(new Set(['A']));
    k.sync(new Set());
    await tick();
    expect(log).toEqual(['+A', '-A']);
    expect(k.ids).toEqual([]);
  });
});

describe('recorder', () => {
  const t = (n: number) => ({ k: 't', d: { ts: n, price: 1, size: 1, side: 'buy' } }) as any;
  beforeEach(() => void vi.useFakeTimers());

  it('stores chunks in order, also when a write is slow', async () => {
    const got: [number, number[]][] = [];
    const r = new Recorder('X', 1, 'live-recording', async (_m, n, ev) => {
      await new Promise((f) => setTimeout(f, n === 0 ? 5000 : 10));
      got.push([n, ev.map((e) => e.d.ts)]);
    });
    r.push(t(1));
    await vi.advanceTimersByTimeAsync(2100); // first flush, slow
    r.push(t(2));
    r.push(t(3));
    await vi.advanceTimersByTimeAsync(2100);
    r.push(t(4));
    const done = r.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    await done;
    expect(got).toEqual([[0, [1]], [1, [2, 3]], [2, [4]]]);
    expect(r.meta.trades).toBe(4);
  });

  it('a failed write ends the recording without a hole and says why', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const got: number[] = [];
    const r = new Recorder('X', 1, 'live-recording', async (_m, n) => {
      if (n === 1) throw new DOMException('disk full', 'QuotaExceededError');
      got.push(n);
    });
    for (let i = 0; i < 4; i++) {
      r.push(t(i));
      await vi.advanceTimersByTimeAsync(2100);
    }
    expect(got).toEqual([0]); // nothing after the gap
    expect(r.active).toBe(false);
    expect(r.error).toBe('disk full');
    await r.stop();
  });
});

describe('venue liquidity share', () => {
  const venue = (id: string, tick: number, levels: number) => {
    const book = new OrderBook(tick);
    const side = (s: number) => Array.from({ length: levels }, (_, i) => [1000 + s * (i + 1) * tick, 1] as [number, number]);
    book.loadSnapshot({ ts: 0, bids: side(-1), asks: side(1) });
    return { id, book, inst: { tickSize: tick } } as any;
  };
  it('compares only the distance that every book covers', () => {
    // A publishes ±10 (1 %), B only ±2 (0.2 %), both with 1 unit per tick of 1
    const { frac, rows } = venueShare([venue('A', 1, 10), venue('B', 1, 2)], 0.005);
    expect(frac).toBeCloseTo(0.002, 9);
    expect(rows).toEqual([{ venue: 'A', bid: 2, ask: 2 }, { venue: 'B', bid: 2, ask: 2 }]);
  });
  it('uses the requested distance when all books are deep enough, and skips books that are not ready', () => {
    const empty = { id: 'C', book: new OrderBook(1), inst: { tickSize: 1 } } as any;
    const { frac, rows } = venueShare([venue('A', 1, 10), venue('B', 0.5, 40), empty], 0.005);
    expect(frac).toBe(0.005);
    expect(rows).toEqual([{ venue: 'A', bid: 5, ask: 5 }, { venue: 'B', bid: 10, ask: 10 }]);
    expect(venueShare([], 0.005).rows).toEqual([]);
  });
});

describe('paper account', () => {
  const book = () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 5]], asks: [[101, 5]] });
    return b;
  };
  const base = { symbol: 'X', reduceOnly: false, postOnly: false, tif: 'GTC' as const };
  const mk = (cfg: any = {}) => new PaperEngine({ takerBps: 0, makerBps: 0, startBalance: 10_000, ...cfg });

  it('equity ignores prices it does not have and positions that are flat', () => {
    const p = mk();
    p.place({ ...base, side: 'buy', type: 'market', qty: 2 }, book(), 1);
    p.onTrade('X', 2, 111, 1, 'buy', null);
    expect(p.equity()).toBe(10_020);
    expect(p.equity({ X: NaN })).toBe(10_020);
    expect(p.equity({ X: 106 })).toBe(10_010);
    p.place({ ...base, side: 'sell', type: 'market', qty: 2 }, book(), 3);
    expect(p.equity({ X: 1e9 })).toBe(10_000 - 4); // bought 101, sold 99
  });

  it('a restart keeps the day, so the daily loss limit still holds', () => {
    const limits = { maxOrderQty: 50, maxPositionNotional: 1e6, maxDailyLoss: 100 };
    const day = Date.UTC(2026, 11, 7, 12);
    const p = mk({ limits });
    p.snapshot(day);
    p.place({ ...base, side: 'buy', type: 'market', qty: 5 }, book(), day);
    p.onTrade('X', day + 1, 75, 1, 'sell', null); // −130
    const q = mk();
    q.load(JSON.parse(JSON.stringify(p.toJSON())));
    q.snapshot(day + 60_000);
    expect(q.equity()).toBe(9870);
    const r = q.place({ ...base, side: 'buy', type: 'market', qty: 1 }, book(), day + 60_001);
    expect(r.status).toBe('rejected');
    expect(r.reason).toMatch(/daily loss limit/);
    // the next UTC day starts afresh
    q.snapshot(day + 86_400_000);
    expect(q.place({ ...base, side: 'buy', type: 'market', qty: 1 }, book(), day + 86_400_001).status).toBe('filled');
  });

  it('the equity curve has no false step while a restored position has no price yet', () => {
    const p = mk();
    p.place({ ...base, side: 'buy', type: 'market', qty: 1 }, book(), 1);
    const j = JSON.parse(JSON.stringify(p.toJSON()));
    j.lastPx = []; // as saved by older versions
    const q = mk();
    q.load(j);
    q.snapshot(1000);
    expect(q.equityCurve).toEqual([]);
    q.onTrade('X', 2000, 121, 1, 'buy', null);
    q.snapshot(3000);
    expect(q.equityCurve.map((e) => e.eq)).toEqual([10_020]);
  });

  it('the log says what happened to orders that ended unfilled, and is restored', () => {
    const p = mk();
    p.place({ ...base, side: 'buy', type: 'market', qty: 1 }, null, 1);
    p.place({ ...base, side: 'buy', type: 'limit', price: 101, qty: 8, tif: 'IOC' as any }, book(), 2);
    const bad = p.log.filter((l) => l.level === 'warn').map((l) => l.msg);
    expect(bad).toHaveLength(2);
    expect(bad[1]).toMatch(/CANCEL .*5 of 8 filled/);
    expect(p.orders[1].status).toBe('cancelled'); // the rest of an IOC must not keep working
    const q = mk();
    q.load(JSON.parse(JSON.stringify(p.toJSON())));
    expect(q.log).toEqual(p.log);
  });

  it('symbols with a position or a live order stay connected, finished ones do not', () => {
    const p = mk();
    p.place({ ...base, side: 'buy', type: 'market', qty: 1 }, book(), 1);
    const o = p.place({ ...base, symbol: 'Y', side: 'sell', type: 'stop', stopPx: 90, qty: 1 }, book(), 2);
    expect([...p.activeSymbols()].sort()).toEqual(['X', 'Y']);
    p.cancel(o.id, 3);
    p.place({ ...base, side: 'sell', type: 'market', qty: 1 }, book(), 4);
    expect([...p.activeSymbols()]).toEqual([]);
  });
});

describe('liquidations and funding', () => {
  it('a liquidation SELL order is a liquidated long; fills beat the order price', () => {
    const l = parseForceOrder({ s: 'BTCUSDT', S: 'SELL', T: 5, p: '100', ap: '99.5', q: '3', z: '2' });
    expect(l).toEqual({ ts: 5, symbol: 'BTCUSDT', side: 'sell', price: 99.5, size: 2 });
    expect(parseForceOrder({ s: 'B', S: 'BUY', T: 6, p: '100', ap: '0', q: '3', z: '0' })).toMatchObject({ side: 'buy', price: 100, size: 3 });
    const at = (ts: number, side: any) => ({ ts, side, price: 10, size: 2 });
    expect(liquidationTotals([at(1, 'sell'), at(5, 'sell'), at(6, 'buy'), at(7, 'buy')], 5)).toEqual({ longs: 20, shorts: 40 });
  });

  it('funding intervals come from the exchange: unlisted symbols 8 h, unavailable means unknown', async () => {
    const B = async () => (vi.resetModules(), import('../src/data/binance'));
    const exch = { symbols: ['AAAUSDT', 'BBBUSDT'].map((s) => ({ symbol: s, status: 'TRADING', contractType: 'PERPETUAL', baseAsset: s.slice(0, 3), quoteAsset: 'USDT', filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.1' }, { filterType: 'LOT_SIZE', stepSize: '1' }] })) };
    let ok = true;
    vi.stubGlobal('fetch', async (u: string) => {
      if (u.includes('fundingInfo')) return ok ? { ok: true, status: 200, json: async () => [{ symbol: 'AAAUSDT', fundingIntervalHours: 4 }] } : { ok: false, status: 404, statusText: 'no' };
      return { ok: true, status: 200, json: async () => exch };
    });
    expect((await (await B()).loadInstruments('perp')).map((i) => i.fundingIntervalH)).toEqual([4, 8]);
    ok = false;
    expect((await (await B()).loadInstruments('perp')).map((i) => i.fundingIntervalH)).toEqual([undefined, undefined]);
  });
});
