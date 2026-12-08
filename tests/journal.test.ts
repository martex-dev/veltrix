import { describe, expect, it } from 'vitest';
import { Journal, NO_RULES, dayKey, filterTrades, groupBy, journalStats, parseCsv, parseFills, tagsOf, weekKey, whatIf, type JTrade } from '../src/paper/journal';
import type { Fill } from '../src/paper/engine';

const H = 3_600_000;
const D0 = new Date(2026, 5, 1, 9).getTime(); // Monday 1 June 2026, 09:00 local
let k = 0;
const T = (entryH: number, pnl: number, o: Partial<JTrade> = {}): JTrade => ({ id: `t${k++}`, source: 'sim', symbol: 'BINANCEF:BTCUSDT', side: 1, entryT: D0 + entryH * H, exitT: D0 + entryH * H + H / 2, avgEntry: 1, avgExit: 1, size: 1, pnl, fees: 1, mae: null, mfe: null, note: '', setup: '', ...o });
let fid = 0;
const F = (ts: number, side: 'buy' | 'sell', qty: number, price: number, symbol = 'X'): Fill => ({ id: ++fid, orderId: 0, ts, symbol, side, qty, price, fee: 0.5, liquidity: 'taker', realized: 0 });

describe('journal statistics', () => {
  it('hand-computed dashboard', () => {
    const s = journalStats([T(0, 100), T(1, -50), T(2, -50), T(3, 200), T(4, 0)]);
    expect(s).toMatchObject({ n: 5, pnl: 200, wins: 2, losses: 2, best: 200, worst: -50, maxDd: 100, streakW: 1, streakL: 2, fees: 5 });
    expect(s.profitFactor).toBeCloseTo(3);
    expect(s.payoff).toBeCloseTo(3);
    expect(s.expectancy).toBeCloseTo(40);
    expect(s.winPct).toBeCloseTo(0.4);
  });
  it('a drawdown from the start counts; only winners gives an infinite profit factor', () => {
    expect(journalStats([T(0, -10), T(1, 5)]).maxDd).toBe(10);
    expect(journalStats([T(0, 10)]).profitFactor).toBe(Infinity);
    expect(journalStats([]).n).toBe(0);
  });
  it('order of exit decides, not of the list', () => {
    expect(journalStats([T(3, 200), T(0, -50)]).maxDd).toBe(50);
  });
});

describe('tags and filters', () => {
  it('finds hashtags in any language, once', () => {
    expect(tagsOf('Took it #FOMO, again #fomo and #good-read #план. c#')).toEqual(['fomo', 'good-read', 'план']);
  });
  const ts = [T(0, 10, { note: '#fomo #plan' }), T(1, -5, { note: '#fomo', side: -1 }), T(2, 7, { symbol: 'BINANCEF:ETHUSDT' })];
  it('values of one dimension are alternatives, dimensions all apply', () => {
    expect(filterTrades(ts, { tag: ['#fomo'] })).toHaveLength(2);
    expect(filterTrades(ts, { tag: ['#fomo'], side: ['short'] })).toHaveLength(1);
    expect(filterTrades(ts, { symbol: ['BTCUSDT', 'ETHUSDT'] })).toHaveLength(3);
    expect(filterTrades(ts, { symbol: [] })).toHaveLength(3);
  });
  it('a trade counts under each of its tags', () => {
    const g = groupBy(ts, 'tag');
    expect(g.find((x) => x.key === '#fomo')).toMatchObject({ n: 2, pnl: 5 });
    expect(g.find((x) => x.key === '#plan')).toMatchObject({ n: 1, pnl: 10 });
    expect(g.find((x) => x.key === 'no tag')).toMatchObject({ n: 1, pnl: 7 });
  });
  it('weekdays in calendar order', () => {
    expect(groupBy([T(24, 1), T(0, 1), T(6 * 24, 1)], 'weekday').map((x) => x.key)).toEqual(['Mon', 'Tue', 'Sun']);
  });
  it('days and weeks are local', () => {
    expect(dayKey(new Date(2026, 0, 5, 0, 1).getTime())).toBe('2026-01-05');
    expect(weekKey(new Date(2026, 5, 7, 23, 59).getTime())).toBe('2026-06-01'); // Sunday belongs to Monday's week
    expect(weekKey(new Date(2026, 5, 8, 0, 1).getTime())).toBe('2026-06-08');
  });
});

describe('what-if rules', () => {
  const ids = (x: JTrade[]) => x.map((t) => t.pnl);
  it('no rules keep everything', () => expect(whatIf([T(0, 1), T(1, -1)], NO_RULES).dropped).toHaveLength(0));
  it('daily loss stops the day, not the next one', () => {
    const r = whatIf([T(0, -60), T(1, -50), T(2, 30), T(24, 5)], { ...NO_RULES, dayLoss: 100 });
    expect(ids(r.dropped)).toEqual([30]);
    expect(ids(r.kept)).toEqual([-60, -50, 5]);
  });
  it('a trade already open when the rule fires runs on', () => {
    const r = whatIf([T(0, -120), T(0.25, 40), T(1, 30)], { ...NO_RULES, dayLoss: 100 });
    expect(ids(r.kept)).toEqual([-120, 40]);
  });
  it('weekly loss stops until Monday', () => {
    const r = whatIf([T(0, -200), T(24, 1), T(5 * 24, 2), T(7 * 24, 3)], { ...NO_RULES, weekLoss: 150 });
    expect(ids(r.kept)).toEqual([-200, 3]);
  });
  it('losers, losers in a row, one loss, target, trade count', () => {
    const t = [T(0, -1), T(1, 2), T(2, -1), T(3, -1), T(4, 9)];
    expect(ids(whatIf(t, { ...NO_RULES, losers: 2 }).kept)).toEqual([-1, 2, -1]);
    expect(ids(whatIf(t, { ...NO_RULES, inRow: 2 }).kept)).toEqual([-1, 2, -1, -1]);
    expect(ids(whatIf(t, { ...NO_RULES, oneLoss: 1 }).kept)).toEqual([-1]);
    expect(ids(whatIf(t, { ...NO_RULES, dayTarget: 1 }).kept)).toEqual([-1, 2]);
    expect(ids(whatIf(t, { ...NO_RULES, maxTrades: 3 }).kept)).toEqual([-1, 2, -1]);
  });
});

describe('fills import', () => {
  it('CSV with quotes, separators and CRLF', () => {
    expect(parseCsv('a;b\r\n"x;1";"say ""hi"""\r\n\r\n')).toEqual([['a', 'b'], ['x;1', 'say "hi"']]);
  });
  it('reads a Binance-style export, newest first, UTC', () => {
    const r = parseFills('Date(UTC),Pair,Side,Price,Executed,Amount,Fee\n2026-06-01 10:05:00,BTCUSDT,SELL,"50,100",0.5BTC,25050USDT,10USDT\n2026-06-01 10:00:00,BTCUSDT,BUY,"50,000",0.5BTC,25000USDT,10USDT\nrubbish,,,,,,\n');
    expect(r.bad).toBe(1);
    expect(r.fills.map((f) => f.side)).toEqual(['buy', 'sell']);
    expect(r.fills[0]).toMatchObject({ ts: Date.UTC(2026, 5, 1, 10), price: 50000, qty: 0.5, fee: 10 });
  });
  it('reads epoch milliseconds and says which column is missing', () => {
    expect(parseFills('time,symbol,side,price,qty\n1780000000000,ETH,b,10,-2').fills[0]).toMatchObject({ ts: 1780000000000, side: 'buy', qty: 2, fee: 0 });
    expect(() => parseFills('time,symbol,price,qty\n1,2,3,4')).toThrow(/side/);
  });
});

describe('journal store', () => {
  it('adds closed positions once, also when the history grows', () => {
    const saved: any[] = [];
    const j = new Journal((d) => saved.push(JSON.parse(JSON.stringify(d))));
    const f = [F(1000, 'buy', 1, 100), F(2000, 'sell', 1, 110)];
    expect(j.addFills(f, 'sim')).toBe(1);
    expect(j.trades[0].pnl).toBeCloseTo(9);
    expect(j.addFills(f, 'sim')).toBe(0);
    const g = [...f, F(2000, 'sell', 2, 110), F(3000, 'buy', 2, 100)];
    expect(j.addFills(g, 'sim')).toBe(1);
    expect(j.addFills([F(4000, 'buy', 1, 100)], 'sim')).toBe(0); // still open
    expect(saved.at(-1).trades).toHaveLength(2);
    // the same history whose beginning is missing must not add a second version of a known trade
    expect(j.addFills(g.slice(1), 'sim')).toBe(0);
  });
  it('a removed trade stays removed; notes and days survive a reload', () => {
    let d: any;
    const j = new Journal((x) => (d = JSON.parse(JSON.stringify(x))));
    const f = [F(1, 'buy', 1, 1), F(2, 'sell', 1, 2), F(3, 'buy', 1, 1), F(4, 'sell', 1, 2)];
    j.addFills(f, 'sim');
    j.edit(j.trades[1].id, { note: '#x' });
    j.remove([j.trades[0].id]);
    j.setDay('2026-06-01', { plan: 'wait' });
    const k = new Journal();
    k.load(d);
    expect(k.addFills(f, 'sim')).toBe(0);
    expect(k.trades.map((t) => t.note)).toEqual(['#x']);
    expect(k.days['2026-06-01']).toEqual({ plan: 'wait', review: '' });
    expect(k.queue()).toHaveLength(0);
  });
  it('ignores damaged storage', () => {
    const j = new Journal();
    j.load({ trades: [null, { id: 1 }] as any, days: 'x' as any, setups: [{}] as any });
    expect(j.trades).toEqual([]);
    expect(j.setups).toEqual([]);
  });
});
