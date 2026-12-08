import { describe, expect, it } from 'vitest';
import { EXAMPLES, MAX_ERRORS, ScriptRuntime, barMs, type SBar } from '../src/engines/script';

const M = { symbol: 'X', tick: 0.5, lot: 0.01 };
const make = (code: string, v: Record<string, number> = {}) => new ScriptRuntime(code, v, M);
const tr = (time: number, price: number, size = 1, side: 'buy' | 'sell' = 'buy') => ({ time, price, size, side });
const bar = (time: number, c: number, o: Partial<SBar> = {}): SBar => ({ time, open: c, high: c + 1, low: c - 1, close: c, volume: 1, delta: 0, past: true, ...o });

describe('scripts', () => {
  it('reads bar lengths', () => {
    expect([barMs('10s'), barMs('5m'), barMs('1d')]).toEqual([10_000, 300_000, 86_400_000]);
    expect(barMs('0m')).toBeNaN();
    expect(barMs('m')).toBeNaN();
  });
  it('declares lines, parameters and bars', () => {
    const r = make(`const n = param('n', 5, {min: 1}); const l = line('a'); line('b', {pane: 'price', color: '#ff0000'}); onBar('1m', () => {}); onBar('1m', () => {}); log(n);`, { n: 9 });
    expect(r.info()).toEqual({ lines: [{ name: 'a', pane: 'a', color: undefined }, { name: 'b', pane: 'price', color: '#ff0000' }], params: [{ name: 'n', def: 5, min: 1, max: undefined, step: undefined }], bars: ['1m'] });
    expect(r.drain().logs).toEqual(['9']);
  });
  it('says what is wrong with a script that cannot start', () => {
    expect(() => make('let = 3')).toThrow();
    expect(() => make(`onBar('1x', () => {})`)).toThrow(/bar length/);
    expect(() => make('undefinedThing()')).toThrow(/undefinedThing/);
    expect(() => make('onTrade(3)')).toThrow(/function/);
  });
  it('passes trades, book and timers on, with market time', () => {
    const r = make(`const l = line('x'); onTrade(t => l.add(t.price)); onBook(b => log(b.bid)); every(500, () => log('t' + now()));`);
    r.start({});
    r.trade(tr(1000, 10));
    r.book({ time: 1100, bid: 9, ask: 11, bids: [], asks: [] });
    r.tick(1200);
    r.tick(1400);
    r.tick(1700);
    const o = r.drain();
    expect(o.points).toEqual([[0, 1000, 10]]);
    expect(o.logs).toEqual(['9', 't1200', 't1700']);
    expect(r.drain().points).toEqual([]);
  });
  it('builds bars from trades and finishes them once', () => {
    const r = make(`onBar('1m', (b, all) => log([b.time, b.open, b.high, b.low, b.close, b.volume, b.delta, all.length].join(' ')));`);
    r.start({});
    r.trade(tr(60_000, 10, 2));
    r.trade(tr(70_000, 14, 1, 'sell'));
    r.trade(tr(119_999, 8, 1));
    r.tick(120_500); // a second of patience for late trades
    expect(r.drain().logs).toEqual([]);
    r.tick(121_000);
    expect(r.drain().logs).toEqual(['60000 10 14 8 8 4 2 1']);
    r.trade(tr(119_999, 99)); // too late: not a second bar for the same minute
    r.trade(tr(121_500, 9));
    r.trade(tr(180_000, 12));
    expect(r.drain().logs).toEqual(['120000 9 9 9 9 1 1 2']);
  });
  it('starts with history, in order across bar lengths, and continues the forming bar', () => {
    const r = make(`onBar('1m', b => { log('m' + b.time / 60000 + (b.past ? 'p' : '') + ' ' + b.volume); buy(1) }); onBar('2m', b => log('M' + b.time / 60000 + (b.past ? 'p' : '')));`);
    r.start({ '1m': { bars: [bar(0, 10), bar(60_000, 11)], forming: bar(120_000, 12, { volume: 5 }), until: 130_000 }, '2m': { bars: [bar(0, 11)], until: 130_000 } });
    const o = r.drain();
    expect(o.logs).toEqual(['m0p 1', 'm1p 1', 'M0p']);
    expect(o.orders).toEqual([]); // none on history
    r.trade(tr(129_000, 12)); // already in the forming bar
    r.trade(tr(131_000, 13, 2));
    r.trade(tr(180_000, 13));
    const p = r.drain();
    expect(p.logs).toEqual(['m2 7']);
    expect(p.orders).toHaveLength(1);
  });
  it('asks for simulated orders', () => {
    const r = make(`onTrade(t => { if (position().qty === 0) buy(0.5, { stopLoss: 9, target: 12 }); else flatten(); });`);
    r.start({});
    r.tick(0, { qty: 0, avg: 0, equity: 100 });
    r.trade(tr(1, 10));
    r.tick(2, { qty: 0.5, avg: 10, equity: 100 });
    r.trade(tr(3, 11));
    expect(r.drain().orders).toEqual([{ kind: 'order', side: 'buy', qty: 0.5, limit: undefined, stop: undefined, target: 12, stopLoss: 9 }, { kind: 'flat', side: 'sell', qty: 0 }]);
  });
  it('stops a script that floods orders or keeps failing, and names the line', () => {
    const flood = make(`onTrade(t => { for (let i = 0; i < 100; i++) sell(1); });`);
    flood.start({});
    flood.trade(tr(1, 1));
    expect(flood.drain().orders.length).toBeLessThanOrEqual(10);
    expect(flood.stopped).toMatch(/too many orders/);
    const bad = make(`let a = null;\nonTrade(t => {\n  a.b = 1;\n});`);
    bad.start({});
    for (let i = 0; i < 50; i++) bad.trade(tr(i, 1));
    const o = bad.drain();
    expect(o.logs).toHaveLength(MAX_ERRORS);
    expect(o.logs[0]).toMatch(/error in line 3/);
    expect(o.stopped).toMatch(/errors/);
    expect(() => make(`stop('done')`)).not.toThrow();
  });
  it('does not let points, marks or logs grow without end', () => {
    const r = make(`const l = line('x'); onTrade(t => { for (let i = 0; i < 9999; i++) { l.add(i); mark('m'); log('l'); } });`);
    r.start({});
    r.trade(tr(1, 1));
    const o = r.drain();
    expect(o.points.length).toBe(4000);
    expect(o.marks.length).toBe(200);
    expect(o.logs.length).toBe(50);
  });
  it('runs every example', () => {
    for (const [name, code] of Object.entries(EXAMPLES)) {
      const r = make(code);
      const wants = r.info().bars;
      const hist = Array.from({ length: 100 }, (_, i) => bar(i * 60_000, 100 + 10 * Math.sin(i / 6)));
      r.start(Object.fromEntries(wants.map((w) => [w, { bars: hist, until: 6_000_000 }])));
      for (let i = 0; i < 400; i++) {
        const t = 6_000_001 + i * 1000;
        r.trade(tr(t, 100 + i * 0.3, 1, i % 3 ? 'buy' : 'sell'));
        r.book({ time: t, bid: 99, ask: 101, bids: [[99, 3]], asks: [[101, 1]] });
        r.tick(t, { qty: 0, avg: 0, equity: 1 });
      }
      const o = r.drain();
      expect(r.stopped, name).toBe('');
      expect(o.logs, name).toEqual([]);
      expect(o.points.length, name).toBeGreaterThan(50);
      if (name.startsWith('Breakout')) expect(o.orders[0]).toMatchObject({ side: 'buy', qty: 0.01 });
      if (name === 'Book imbalance') expect(o.points[0][2]).toBe(75);
    }
  });
});
