/**
 * Alert engine wiring: session hooks → rules → hits, with a fake session module
 * (no network, no UI). Covers price crossings, flow events, funding, bursts and
 * Large Trades (reconstructed tapes, observed Coinbase tapes, individual trades).
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const hooks = vi.hoisted(() => ({ trade: new Set<any>(), mark: new Set<any>(), flow: new Set<any>(), tape: new Set<any>() }));
const live = vi.hoisted(() => new Map<string, any>());
vi.mock('../src/data/session', () => ({ sessionHooks: hooks, sessions: { get: (id: string) => live.get(id), acquire: async () => ({}), release: () => {} } }));
vi.mock('../src/data/binance', () => ({ klines: async () => [] }));
vi.mock('../src/ui/components/common', () => ({ useToasts: { getState: () => ({ push: () => {} }) } }));

let A: typeof import('../src/alerts/alerts');
beforeAll(async () => {
  vi.useFakeTimers();
  A = await import('../src/alerts/alerts');
});

const S = (id: string) => ({ id }) as any;
const trade = (sym: string, ts: number, price: number, size: number, side: 'buy' | 'sell') => hooks.trade.forEach((h) => h(S(sym), { ts, price, size, side }));
const add = (r: any) => {
  A.useAlerts.getState().add({ repeat: false, sound: false, value: 0, ...r });
  return A.useAlerts.getState().rules[A.useAlerts.getState().rules.length - 1].id;
};
const hitsOf = (id: string) => A.useAlerts.getState().hits.filter((h) => h.rule === id).map((h) => h.text);

beforeEach(() => A.useAlerts.setState({ rules: [], hits: [] }));

describe('alert orders and active hours', () => {
  it('places the simulated order when it fires, and says so in the log', async () => {
    const { paper } = await import('../src/paper/instance');
    const { OrderBook } = await import('../src/engines/orderbook');
    const book = new OrderBook(1);
    book.loadSnapshot({ ts: 0, bids: [[99, 10]], asks: [[100, 10]] });
    live.set('B:T', { id: 'B:T', book, now: () => 5, inst: { lotSize: 0.1, tickSize: 1 } });
    const up = add({ symbol: 'B:T', kind: 'price-above', value: 100, trade: { side: 'buy', qty: 2 } });
    trade('B:T', 1, 99, 1, 'buy');
    trade('B:T', 2, 100, 1, 'buy');
    expect(hitsOf(up)).toEqual(['price crossed above 100 (last 100) · SIM buy 2 filled @ 100']);
    expect(paper.positions.get('B:T')!.qty).toBe(2);
    const dn = add({ symbol: 'B:T', kind: 'price-below', value: 98, trade: { side: 'flat', qty: 0 } });
    trade('B:T', 3, 98, 1, 'sell');
    expect(hitsOf(dn)[0]).toContain('SIM position 2 closed');
    expect(paper.positions.get('B:T')!.qty).toBe(0);
    const off = add({ symbol: 'B:Q', kind: 'price-above', value: 100, trade: { side: 'buy', qty: 2 } });
    trade('B:Q', 1, 99, 1, 'buy');
    trade('B:Q', 2, 100, 1, 'buy');
    expect(hitsOf(off)[0]).toContain('not placed');
  });
  it('stays quiet outside its hours and switches itself off at its end time', async () => {
    const { activeAt, fmtHours, parseHours } = await import('../src/alerts/rules');
    expect(parseHours('08:00-17:30')).toEqual([480, 1050]);
    expect(fmtHours([480, 1050])).toBe('08:00–17:30');
    for (const bad of ['', '8', '25:00-26:00', '10:00-10:00', '10:75-11:00']) expect(parseHours(bad)).toBeNull();
    const at = (h: number, m = 0) => new Date(2026, 0, 5, h, m).getTime();
    expect([at(7, 59), at(8), at(17, 29), at(17, 30)].map((t) => activeAt({ hours: [480, 1050] }, t))).toEqual([false, true, true, false]);
    expect([at(23), at(1), at(3)].map((t) => activeAt({ hours: [1320, 120] }, t))).toEqual([true, true, false]);
    const id = add({ symbol: 'B:U', kind: 'price-above', value: 100, until: 10 });
    trade('B:U', 11, 99, 1, 'buy');
    trade('B:U', 12, 100, 1, 'buy');
    expect(hitsOf(id)).toEqual([]);
    expect(A.useAlerts.getState().rules[0].enabled).toBe(false);
  });
});

describe('alerts engine wiring', () => {
  it('price-above fires on the crossing trade only, then disables a one-shot rule', () => {
    const id = add({ symbol: 'B:X', kind: 'price-above', value: 100 });
    trade('B:X', 1, 99, 1, 'buy');
    trade('B:X', 2, 99.5, 1, 'buy');
    expect(hitsOf(id)).toEqual([]);
    trade('B:X', 3, 100.5, 1, 'buy');
    trade('B:X', 4, 99, 1, 'sell');
    trade('B:X', 20_000, 101, 1, 'buy');
    expect(hitsOf(id)).toEqual(['price crossed above 100 (last 100.5)']);
    expect(A.useAlerts.getState().rules[0].enabled).toBe(false);
    trade('B:Y', 1, 50, 1, 'buy'); // other symbols are ignored
  });

  it('order-flow rules respect kind, minimum size and the 3 s debounce', () => {
    const id = add({ symbol: 'B:X', kind: 'flow', flowKind: 'sweep', minSize: 2, repeat: true });
    const flow = (ts: number, kind: string, size: number) => hooks.flow.forEach((h) => h(S('B:X'), { ts, kind, size, side: 'buy', price: 1, certainty: 'observed', detail: 'd' }));
    flow(1000, 'sweep', 1); // too small
    flow(1001, 'iceberg', 5); // other kind
    flow(1002, 'sweep', 3);
    flow(2000, 'sweep', 3); // debounced
    flow(5000, 'sweep', 4);
    expect(hitsOf(id).length).toBe(2);
    expect(hitsOf(id)[0]).toMatch(/^sweep buy 3\.000 @ 1/);
  });

  it('funding thresholds fire on mark updates (percent)', () => {
    const id = add({ symbol: 'B:X', kind: 'funding-above', value: 0.05 });
    hooks.mark.forEach((h) => h(S('B:X'), { ts: 1, funding: 0.0004 }));
    hooks.mark.forEach((h) => h(S('B:X'), { ts: 2, funding: 0.0006 }));
    expect(hitsOf(id)).toEqual(['funding 0.0600% ≥ 0.05%']);
  });

  it('absorption bursts use the Bookmap template', () => {
    const id = add({ symbol: 'B:BTCUSDT', kind: 'burst', burstKind: 'absorption', value: 5, windowMs: 1000, levels: 1, repeat: true, template: '${type} ${side} ${size} at ${price}' });
    trade('B:BTCUSDT', 1, 100, 2, 'sell');
    trade('B:BTCUSDT', 100, 100, 3.5, 'sell');
    expect(hitsOf(id)).toEqual(['Absorption Sell 5.500 at 100']); // sizes print with 3 decimals
  });

  it('Large trades: reconstructed tapes on non-order-id venues, closed by the next order or the idle flush', () => {
    const tape = add({ symbol: 'B:BTCUSDT', kind: 'large', value: 5, unit: 'tape', repeat: true });
    const single = add({ symbol: 'B:BTCUSDT', kind: 'large', value: 5, unit: 'trade', repeat: true });
    trade('B:BTCUSDT', 10, 100, 3, 'buy');
    trade('B:BTCUSDT', 10, 101, 3, 'buy'); // same matching time: one order, 2 levels
    trade('B:BTCUSDT', 11, 101, 1, 'sell');
    expect(hitsOf(tape)).toEqual(['Large buy tape (2 fills, 2 levels, reconstructed) at BTCUSDT: 6 @ 100.5']);
    expect(hitsOf(single)).toEqual([]); // no single fill reached 5
    trade('B:BTCUSDT', 12, 101, 7, 'sell');
    expect(hitsOf(single)).toEqual(['Large sell trade at BTCUSDT: 7 @ 101']);
    vi.advanceTimersByTime(1000); // idle: the open 7-lot tape closes
    expect(hitsOf(tape).length).toBe(2);
  });

  it('Large trades on Coinbase use observed taker-id tapes, not timestamps', () => {
    const id = add({ symbol: 'COINBASE:BTC-USD', kind: 'large', value: 5, unit: 'tape', repeat: true });
    trade('COINBASE:BTC-USD', 1, 100, 6, 'buy'); // ignored for tape mode on Coinbase
    vi.advanceTimersByTime(1000);
    expect(hitsOf(id)).toEqual([]);
    hooks.tape.forEach((h) => h(S('COINBASE:BTC-USD'), { t0: 1, t1: 2, side: -1, volume: 8, vwap: 99.5, fills: 4, makers: 3, cls: 'fragmented' }));
    expect(hitsOf(id)).toEqual(['Large sell tape (4 fills, 3 levels, by order id) at BTC-USD: 8 @ 99.5']);
  });
});
