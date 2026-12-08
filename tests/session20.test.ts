/** Session 20: the order-flow checklist (quotes, sessions, naked POCs, TPO, VWAP bands, divergences, linking, ladder, scripts). */
import { describe, expect, it } from 'vitest';
import { QuoteHistory, printAt } from '../src/engines/quotes';
import { cvdDivergences } from '../src/engines/cvdDiv';
import { FootprintEngine, diagonalImbalances, flowSignals, unfinishedTick } from '../src/engines/footprint';
import { applyLinkMessage, linkMessage } from '../src/workspace/store';
import { exitLegs, ladderBracket, LADDER_BRACKET, DEFAULT_EXITS } from '../src/paper/exits';
import { bookBalance } from '../src/engines/ladder';
import { PaperEngine } from '../src/paper/engine';
import { MarketSession } from '../src/data/session';
import { US_CASH, firstTouch, keyNodes, nakedPocs, profileFromCandles, sessionProfiles, sessionSpans, slice, tpoFromCandles, zoneOffset } from '../src/engines/sessionProfiles';
import { poorExtremes, profileFromTrades } from '../src/engines/profile';
import { candleProfile } from '../src/engines/levels';
import { STUDY_BY_ID } from '../src/engines/studies';
import { TradeCandles, candleLen } from '../src/engines/tradeCandles';
import { TradeStore } from '../src/engines/tradeStore';
import { chartEvents } from '../src/ui/chartEvents';
import { ScriptRuntime } from '../src/engines/script';
import type { Candle } from '../src/core/types';

const H = 3_600_000,
  D = 24 * H;
const c = (t: number, l: number, h: number, v = 1, o = l, cl = h): Candle => ({ t, o, h, l, c: cl, v, vb: v / 2 });

describe('quotes', () => {
  it('a trade is compared with the quote before it, not with the one it caused', () => {
    const q = new QuoteHistory(10);
    q.push(1000, 99, 100);
    q.push(2000, 100, 101);
    expect(q.before(2000)).toMatchObject({ bid: 99, ask: 100 });
    expect(q.before(2001)).toMatchObject({ bid: 100, ask: 101 });
    expect(q.before(1000)).toBeNull();
  });
  it('a standing quote stays valid, a silent one goes stale', () => {
    const q = new QuoteHistory(10);
    q.push(0, 99, 100);
    expect(q.before(20_000)).toBeNull();
    q.push(19_000, 99, 100);
    expect(q.length).toBe(1);
    expect(q.before(20_000)).toMatchObject({ bid: 99 });
  });
  it('keeps the newest entries and the time order', () => {
    const q = new QuoteHistory(4);
    for (let i = 0; i < 9; i++) q.push(i * 10, 100 + i, 101 + i);
    expect(q.length).toBe(4);
    expect([q.tsAt(0), q.tsAt(3)]).toEqual([50, 80]);
    q.push(5, 50, 51); // late
    expect(q.tsAt(3)).toBe(80);
    expect(q.bidAt(3)).toBe(50);
  });
  it('says where a trade printed', () => {
    const q = { bid: 99, ask: 100 };
    expect(printAt(q, 1, 100, 100, 1)).toBe('ask');
    expect(printAt(q, 1, 100, 102, 1)).toBe('above');
    expect(printAt(q, -1, 99, 99, 1)).toBe('bid');
    expect(printAt(q, -1, 97, 99, 1)).toBe('below');
    expect(printAt({ bid: 99, ask: 103 }, 1, 101, 101, 1)).toBe('mid');
    expect(printAt(null, 1, 1, 1, 1)).toBe('unknown');
    expect(printAt({ bid: 100, ask: 100 }, 1, 100, 100, 1)).toBe('unknown');
  });
});

describe('CVD divergence', () => {
  const bars = (hs: number[], ds: number[]) => hs.map((h, i) => ({ h, l: h - 1, delta: ds[i] }));
  it('price higher high, CVD lower high', () => {
    // swings at 2 and 7; CVD peaks at 30, then at 12
    const hs = [1, 2, 10, 2, 1, 2, 3, 12, 3, 2, 1];
    const b = bars(hs, [10, 10, 10, -10, -10, -5, 2, 5, -2, -2, -2]);
    const d = cvdDivergences(b, { n: 2, maxGap: 20 }).filter((x) => x.side === 'bearish');
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ j: 2, i: 7, ci: 9, p0: 10, p1: 12 });
    expect(d[0].cvd1).toBeLessThan(d[0].cvd0);
  });
  it('none when CVD confirms the high, or when the swings are too far apart', () => {
    const hs = [1, 2, 10, 2, 1, 2, 3, 12, 3, 2, 1];
    expect(cvdDivergences(bars(hs, [1, 1, 1, 1, 1, 1, 1, 9, 1, 1, 1]), { n: 2, maxGap: 20 }).filter((x) => x.side === 'bearish')).toEqual([]);
    expect(cvdDivergences(bars(hs, [10, 10, 10, -10, -10, -5, 2, 5, -2, -2, -2]), { n: 2, maxGap: 3 })).toEqual([]);
  });
  it('never looks ahead: known only n bars after the swing', () => {
    const hs = [1, 2, 10, 2, 1, 2, 3, 12, 3, 2, 1],
      ds = [10, 10, 10, -10, -10, -5, 2, 5, -2, -2, -2];
    for (let k = 1; k <= hs.length; k++) for (const d of cvdDivergences(bars(hs.slice(0, k), ds.slice(0, k)), { n: 2, maxGap: 20 })) expect(d.ci).toBeLessThan(k);
  });
});

describe('footprint details', () => {
  const bar = (trades: [number, number, 'buy' | 'sell'][], group = 1) => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 60_000 }, tick: 1, group });
    trades.forEach(([price, size, side], i) => f.onTrade(1000 + i, price, size, side === 'buy' ? 1 : -1));
    return f.bars[f.bars.length - 1];
  };
  it('an unfinished auction is both sides at the exact extreme tick, even when rows are wide', () => {
    // high 109: both sides; low 100: sellers only, though its row of 10 ticks has buyers too
    const b = bar([[105, 1, 'buy'], [109, 1, 'buy'], [109, 2, 'sell'], [100, 1, 'sell']], 10);
    expect(unfinishedTick(b)).toEqual({ high: true, low: false });
  });
  it('a new extreme starts its counts afresh', () => {
    const b = bar([[109, 1, 'buy'], [109, 1, 'sell'], [110, 1, 'buy']]);
    expect(unfinishedTick(b).high).toBe(false);
  });
  it('an empty opposite side counts as an imbalance only when asked to, and never at the extreme', () => {
    const b = bar([[100, 5, 'buy'], [101, 5, 'buy'], [102, 5, 'buy']]);
    const o = { ratio: 3, minVol: 1, step: 1, zerosAsOnes: false } as any;
    expect(diagonalImbalances(b, o)).toEqual([]);
    expect(diagonalImbalances(b, { ...o, zeroCounts: true }).map((x) => x.row)).toEqual([101, 102]);
  });
  it('exhaustion: aggression shrinking row by row towards the extreme', () => {
    const b = bar([[100, 20, 'buy'], [101, 20, 'buy'], [102, 9, 'buy'], [103, 4, 'buy'], [104, 1, 'buy'], [100, 1, 'sell']]);
    const o = { group: 1, absorbMult: 100, exhaustMax: 0, closeFrac: 0.3 };
    expect(flowSignals(b, o).filter((x) => x.kind === 'exhaustion')).toEqual([]);
    expect(flowSignals(b, { ...o, exhaustFrac: 0.25 }).filter((x) => x.kind === 'exhaustion')).toMatchObject([{ side: 'buy', row: 104 }]);
  });
});

describe('linked windows', () => {
  const s = { links: { 1: 'A', 2: 'B' }, frames: {}, crosshair: {} } as any;
  it('sends only what changed', () => {
    expect(linkMessage(s, s)).toBeNull();
    expect(linkMessage({ ...s, links: { 1: 'C', 2: 'B' } }, s)).toEqual({ links: { 1: 'C' } });
    expect(linkMessage({ ...s, frames: { 1: '5m' } }, s)).toEqual({ frames: { 1: '5m' } });
  });
  it('applies it without touching the other groups; a replay stays in windows that share it', () => {
    expect(applyLinkMessage(s, { links: { 1: 'C' } as any, frames: { 2: '1m' } as any }, false)).toEqual({ links: { 1: 'C', 2: 'B' }, frames: { 2: '1m' } });
    expect(applyLinkMessage(s, { links: { 1: 'REPLAY:X' } as any }, false).links).toBeUndefined();
    expect(applyLinkMessage(s, { links: { 1: 'REPLAY:X' } as any }, true).links).toMatchObject({ 1: 'REPLAY:X' });
  });
});

describe('ladder and replay trading', () => {
  it('the ladder bracket is one stop and one target in ticks, replaced when changed', () => {
    let l = ladderBracket(DEFAULT_EXITS, 10, 20);
    l = ladderBracket(l, 15, 30);
    expect(l.filter((x) => x.name === LADDER_BRACKET)).toHaveLength(1);
    const legs = exitLegs(l.find((x) => x.name === LADDER_BRACKET)!, 'buy', 100, 0.5);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ stop: 92.5, target: 115 });
  });
  it('balance of the book', () => {
    expect(bookBalance([[1, 3], [2, 3]], [[3, 2]])).toEqual({ bid: 6, ask: 2, share: 0.75 });
    expect(bookBalance([], []).share).toBe(0.5);
  });
  it('a replay without an order book fills market orders at the last trade; a live market does not', () => {
    const p = new PaperEngine({ takerBps: 0, makerBps: 0, startBalance: 10_000 });
    for (const id of ['REPLAY:BTC', 'BTC']) p.onTrade(id, 1, 100, 1, 'buy', null);
    const o = { side: 'buy' as const, type: 'market' as const, qty: 2, reduceOnly: false, postOnly: false, tif: 'IOC' as const };
    expect(p.place({ ...o, symbol: 'REPLAY:BTC' }, null, 2)).toMatchObject({ status: 'filled', avgPx: 100 });
    expect(p.place({ ...o, symbol: 'BTC' }, null, 2).status).toBe('rejected');
  });
  it('recorded quotes are replayed', () => {
    const s = new MarketSession({ id: 'X', symbol: 'X', base: 'X', quote: 'USD', tickSize: 1, lotSize: 1, venue: 'x', kind: 'perp' } as any, 'replay');
    s.ingest({ k: 'q', d: { ts: 1000, bid: 99, ask: 100 } });
    expect(s.quotes.before(1500)).toMatchObject({ bid: 99, ask: 100 });
  });
});

describe('sessions', () => {
  it('New York is five hours behind in winter, four in summer', () => {
    expect(zoneOffset(Date.UTC(2026, 0, 15, 12), US_CASH.zone)).toBe(-5 * H);
    expect(zoneOffset(Date.UTC(2026, 6, 15, 12), US_CASH.zone)).toBe(-4 * H);
  });
  it('cash hours: weekdays 09:30 to 16:00 New York', () => {
    // Thursday 3 to Tuesday 8 December 2026
    const r = sessionSpans(Date.UTC(2026, 11, 3), Date.UTC(2026, 11, 8, 23), 'rth');
    expect(r.map((x) => new Date(x.from).toISOString())).toEqual(['03', '04', '07', '08'].map((d) => `2026-12-${d}T14:30:00.000Z`));
    expect(r[0].to - r[0].from).toBe(6.5 * H);
  });
  it('overnight fills the gaps, weekend included', () => {
    const e = sessionSpans(Date.UTC(2026, 11, 4, 22), Date.UTC(2026, 11, 6), 'eth');
    expect(e).toHaveLength(1);
    expect(new Date(e[0].from).toISOString()).toBe('2026-12-04T21:00:00.000Z');
    expect(new Date(e[0].to).toISOString()).toBe('2026-12-07T14:30:00.000Z');
  });
  it('days and weeks in UTC, weeks from Monday', () => {
    expect(sessionSpans(Date.UTC(2026, 11, 7, 5), Date.UTC(2026, 11, 8, 1), 'day')).toHaveLength(2);
    expect(new Date(sessionSpans(Date.UTC(2026, 11, 9), Date.UTC(2026, 11, 9), 'week')[0].from).getUTCDay()).toBe(1);
  });
});

describe('profiles from candles', () => {
  const t0 = Date.UTC(2026, 11, 1);
  it('keeps the volume, and uses the same rows as profiles from trades', () => {
    const cs = [c(0, 100, 104, 10), c(1, 103, 103, 5)];
    const vp = profileFromCandles(cs, 1, 1);
    expect(vp.total).toBeCloseTo(15);
    expect(vp.poc).toBe(103);
    const st = new TradeStore(10);
    for (const p of [100, 101, 102]) st.push({ ts: p, price: p, size: 1, side: 'buy' });
    expect([...profileFromTrades(st, 0, 1e9, 1, 2).rows.keys()].sort()).toEqual([...profileFromCandles([c(0, 100, 102, 3)], 1, 2).rows.keys()].sort());
    // and agrees with the profile used elsewhere
    const a = profileFromCandles(cs, 2, 1),
      b = candleProfile(cs, 2);
    expect([a.poc, a.vah, a.val, a.total]).toEqual([b.poc, b.vah, b.val, b.total]);
  });
  it('a tick that floating point puts just below its row stays in it', () => {
    // 0.3 / 0.1 = 2.9999999999999996
    expect([...profileFromCandles([c(0, 0.3, 0.3)], 0.1, 1).rows.keys()]).toEqual([3]);
  });
  it('one profile per day; a naked POC ends where price comes back', () => {
    const day = (n: number, l: number, h: number) => Array.from({ length: 24 }, (_, i) => c(t0 + n * D + i * H, l, h, 10));
    // day 0 around 100, day 1 around 200, day 2 from 200 down to 100, at hour 12
    const cs = [...day(0, 98, 102), ...day(1, 198, 202), ...day(2, 198, 202).map((x, i) => (i >= 12 ? { ...x, l: 98 } : x))];
    const at = (now: number) => sessionProfiles(cs.filter((x) => x.t < now), sessionSpans(t0, now - 1, 'day'), now);
    const two = at(t0 + 2 * D);
    expect(two.map((x) => x.done)).toEqual([true, true]);
    expect(nakedPocs(two)).toHaveLength(2);
    const three = at(t0 + 3 * D - 1);
    expect(three[2].done).toBe(false);
    expect(three[0].touched).toBe(t0 + 2 * D + 12 * H);
    expect(three[1].touched).toBe(t0 + 2 * D); // price opened the next day inside it
    expect(nakedPocs(three)).toHaveLength(0);
    for (const q of three) {
      expect(q.poc).toBeGreaterThanOrEqual(q.lo);
      expect(q.poc).toBeLessThanOrEqual(q.hi);
      expect(q.val).toBeLessThanOrEqual(q.poc);
      expect(q.vah).toBeGreaterThanOrEqual(q.poc);
    }
  });
  it('a session the candles do not reach back to is left out', () => {
    const cs = [c(t0 + 2 * H, 1, 2), c(t0 + D, 1, 2)];
    expect(sessionProfiles(cs, sessionSpans(t0, t0 + D, 'day'), t0 + D)).toHaveLength(1);
  });
  it('slices and touches', () => {
    const cs = [0, 1, 2, 3].map((t) => c(t, t * 10, t * 10 + 5));
    expect(slice(cs, 1, 3).map((x) => x.t)).toEqual([1, 2]);
    expect(slice(cs, 2, Infinity)).toHaveLength(2);
    expect(firstTouch(cs, 1, 22)).toBe(2);
    expect(firstTouch(cs, 3, 22)).toBe(Infinity);
  });
  it('nodes: the second hump is a high-volume node, the gap between the humps a low-volume one', () => {
    const cs: Candle[] = [];
    for (let p = 0; p < 60; p++) cs.push(c(p, p, p, 100 * Math.exp(-((p - 15) ** 2) / 40) + 70 * Math.exp(-((p - 45) ** 2) / 40) + 1));
    const n = keyNodes(profileFromCandles(cs, 1, 1));
    expect(n.hvn.some((r) => Math.abs(r - 45) <= 2)).toBe(true);
    expect(n.hvn.some((r) => Math.abs(r - 15) <= 2)).toBe(false); // that one is the POC
    expect(n.lvn.some((r) => r > 25 && r < 35)).toBe(true);
  });
});

describe('market profile from candles', () => {
  // A 100–110, B 105–112, C 111–118 (with a candle of 5 minutes each half)
  const M30 = 30 * 60_000;
  const cs = [c(0, 100, 104), c(5 * 60_000, 103, 110), c(M30, 105, 112), c(2 * M30, 111, 118)];
  const t = tpoFromCandles(cs, 0, 1, 1);
  it('one letter per period and price', () => {
    expect(t.periods).toBe(3);
    expect(t.rows.get(100)).toEqual([0]);
    expect(t.rows.get(104)).toEqual([0]); // two candles of one period: one letter
    expect(t.rows.get(107)).toEqual([0, 1]);
    expect(t.rows.get(112)).toEqual([1, 2]);
  });
  it('initial balance is the first two periods, single prints are rows with one letter', () => {
    expect([t.ibLow, t.ibHigh]).toEqual([100, 112]);
    expect(t.singlePrints).toContain(118);
    expect(t.singlePrints).not.toContain(107);
  });
  it('a poor low has two letters, a tail does not', () => {
    expect(poorExtremes(t)).toEqual({ poorHigh: null, poorLow: null });
    expect(poorExtremes(tpoFromCandles([...cs, c(3 * M30, 100, 118)], 0, 1, 1))).toEqual({ poorHigh: 118, poorLow: 100 });
  });
});

describe('VWAP bands', () => {
  const n = 48,
    d = { t: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], v: [] as number[], vb: [] as number[] };
  for (let i = 0; i < n; i++) {
    const p = 100 + Math.sin(i) * 5;
    d.t.push(Date.UTC(2026, 11, 7, 4) + i * 1_800_000);
    for (const k of ['o', 'h', 'l', 'c'] as const) d[k].push(p);
    d.v.push(1 + (i % 3));
    d.vb.push(0.5);
  }
  it('±1, ±2 and ±3 σ by default', () => {
    for (const id of ['vwap', 'wvwap']) {
      const s = STUDY_BY_ID.get(id)!;
      const r = s.calc(d, Object.fromEntries(s.params.map((p) => [p.key, p.def])));
      expect(Object.keys(r).sort()).toEqual(['+1σ', '+2σ', 'dn', 'up', 'vwap', '−1σ', '−2σ'].sort());
      const i = n - 1,
        sd = r['+1σ'][i] - r.vwap[i];
      expect(sd).toBeGreaterThan(0);
      expect(r.up[i] - r.vwap[i]).toBeCloseTo(3 * sd, 9);
      expect(r.vwap[i] - r['−2σ'][i]).toBeCloseTo(2 * sd, 9);
    }
  });
  it('the US-session VWAP starts again at 09:30 New York', () => {
    const r = STUDY_BY_ID.get('wvwap')!.calc(d, { period: 3, k: 1 });
    const at = d.t.indexOf(Date.UTC(2026, 11, 7, 14, 30));
    expect(at).toBeGreaterThan(0);
    expect(r.vwap[at]).toBeCloseTo(d.c[at], 9);
    expect(r.vwap[at - 1]).not.toBeCloseTo(d.c[at - 1], 3);
  });
});

describe('candles over the heatmap', () => {
  it('are extended trade by trade, and rebuilt when older trades arrive', () => {
    const st = new TradeStore(100);
    const tc = new TradeCandles();
    const full = () => new TradeCandles().update(st, 1000);
    const put = (ts: number, price: number) => st.push({ ts, price, size: 1, side: 'buy' });
    put(1100, 10);
    put(1200, 12);
    expect(tc.update(st, 1000)).toEqual([{ t: 1000, o: 10, h: 12, l: 10, c: 12 }]);
    put(1900, 8);
    put(3000, 9);
    expect(tc.update(st, 1000)).toEqual(full());
    expect(tc.update(st, 1000)).toHaveLength(2);
    expect(tc.update(st, 5000)).toEqual([{ t: 0, o: 10, h: 12, l: 8, c: 9 }]);
    st.clear();
    expect(tc.update(st, 5000)).toEqual([]);
    put(100, 5);
    expect(tc.update(st, 1000)).toEqual([{ t: 0, o: 5, h: 5, l: 5, c: 5 }]);
  });
  it('bar length follows the zoom', () => {
    expect(candleLen(60_000)).toBe(1000);
    expect(candleLen(300_000)).toBe(5000);
    expect(candleLen(1e9)).toBe(900_000);
  });
});

describe('events on the chart', () => {
  const eco = (ts: number, impact: any, country = 'USD') => ({ ts, title: 'CPI', country, impact, forecast: '3%', previous: '2%' });
  const news = (ts: number, tags: string[], link = 'https://x.example/a') => ({ id: `n${ts}${tags}`, source: 'S', title: 'T', link, ts, summary: '', tags });
  it('US releases that matter and headlines about the market, none from the future', () => {
    const e = chartEvents([eco(1, 'High'), eco(2, 'Low'), eco(3, 'High', 'EUR'), eco(99, 'High')], [news(4, ['BTC']), news(5, ['SOL']), news(6, ['MACRO']), news(98, ['BTC'])], 'BTC', 50);
    expect(e.map((x) => [x.t, x.kind, x.strong])).toEqual([[1, 'eco', true], [4, 'news', true], [6, 'news', false]]);
  });
  it('only web links can be opened', () => {
    expect(chartEvents([], [news(1, ['BTC'], 'javascript:alert(1)')], 'BTC', 5)[0].link).toBeUndefined();
  });
});

describe('script arrays and alerts', () => {
  const M = { symbol: 'X', tick: 1, lot: 1 };
  it('trades and book as arrays', () => {
    const r = new ScriptRuntime(`every(100, () => { const t = ticks(2); log(t.price, t.delta, book() ? book().bid : 'none'); });`, {}, M);
    r.start({});
    r.trade({ time: 1, price: 10, size: 1, side: 'buy' });
    r.trade({ time: 2, price: 11, size: 2, side: 'sell' });
    r.trade({ time: 3, price: 12, size: 3, side: 'buy' });
    r.tick(200);
    r.book({ time: 250, bid: 9, ask: 11, bids: [], asks: [] });
    r.tick(400);
    expect(r.drain().logs).toEqual(['[11,12] [-2,3] none', '[11,12] [-2,3] 9']);
  });
  it('alerts at most once a second and not about the past', () => {
    const r = new ScriptRuntime(`onBar('1m', b => alert('bar', b.close)); onTrade(t => alert('trade', t.price));`, {}, M);
    r.start({ '1m': { bars: [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1, delta: 0, past: true }], until: 60_000 } });
    expect(r.drain().alerts).toEqual([]);
    for (const t of [61_000, 61_500, 62_100]) r.trade({ time: t, price: t, size: 1, side: 'buy' });
    expect(r.drain().alerts).toEqual(['trade 61000', 'trade 62100']);
  });
  it('scripts written before may use those names for their own variables', () => {
    expect(() => new ScriptRuntime(`let book = 1; const ticks = 2; function alert() {} // end`, {}, M)).not.toThrow();
  });
});
