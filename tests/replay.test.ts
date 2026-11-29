import { describe, it, expect, beforeAll } from 'vitest';
import type { RecEvent } from '../src/data/recorder';
import type { Instrument } from '../src/core/types';
import { FootprintEngine } from '../src/engines/footprint';
import { rng } from '../src/quant/stats';

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (f: any) => setTimeout(() => f(performance.now()), 16);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

const inst: Instrument = { id: 'TEST:XYZ', exchange: 'test', symbol: 'XYZ', base: 'X', quote: 'USD', type: 'perp', tickSize: 0.5, lotSize: 0.001, multiplier: 1 };

function synthEvents(n = 3000, seed = 9): RecEvent[] {
  const r = rng(seed);
  const ev: RecEvent[] = [];
  let mid = 1000,
    ts = 1_700_000_000_000;
  const bids: [number, number][] = [],
    asks: [number, number][] = [];
  for (let i = 1; i <= 40; i++) {
    bids.push([mid - i * 0.5, +(r() * 5).toFixed(3)]);
    asks.push([mid + i * 0.5, +(r() * 5).toFixed(3)]);
  }
  ev.push({ k: 's', d: { ts, bids, asks } });
  for (let i = 0; i < n; i++) {
    ts += Math.floor(r() * 200);
    if (r() < 0.6) {
      const side = r() < 0.5 ? 'buy' : 'sell';
      const price = side === 'buy' ? mid + 0.5 : mid - 0.5;
      ev.push({ k: 't', d: { ts, price, size: +(r() * 2).toFixed(3), side } });
      if (r() < 0.1) mid += side === 'buy' ? 0.5 : -0.5;
    } else {
      const off = Math.ceil(r() * 20) * 0.5;
      ev.push({ k: 'd', d: { ts, bids: [[mid - off, +(r() * 6).toFixed(3)]], asks: [[mid + off, +(r() * 6).toFixed(3)]] } });
    }
  }
  return ev;
}

async function stateHash(ctl: any) {
  const s = ctl.session;
  const fp = new FootprintEngine({ spec: { type: 'time', value: 60_000 }, tick: inst.tickSize, group: 2 });
  fp.rebuild(s.store);
  return JSON.stringify({
    trades: s.store.length,
    bids: [...s.book.bids.entries()].sort((a: any, b: any) => a[0] - b[0]),
    asks: [...s.book.asks.entries()].sort((a: any, b: any) => a[0] - b[0]),
    volB: [...s.dom.volBid.entries()].sort((a: any, b: any) => a[0] - b[0]),
    volA: [...s.dom.volAsk.entries()].sort((a: any, b: any) => a[0] - b[0]),
    prints: s.tape.prints.length,
    heat: s.heat.length,
    vwap: s.dayVwap.vwap,
    fp: fp.bars.map((b) => [b.t0, b.o, b.h, b.l, b.c, +b.vol.toFixed(6), +b.delta.toFixed(6)]),
  });
}

describe('replay determinism', () => {
  it('two independent replays of the same events produce identical state', async () => {
    const { ReplayController } = await import('../src/data/replay');
    const ev = synthEvents();
    const a = new ReplayController(inst, ev, { id: 'a', label: 'a', hasBook: true });
    a.seek(a.t1);
    const ha = await stateHash(a);
    const b = new ReplayController(inst, ev, { id: 'b', label: 'b', hasBook: true });
    b.seek(b.t1);
    expect(await stateHash(b)).toBe(ha);
    expect(a.idx).toBe(ev.length);
  });

  it('seek backwards then forward reproduces the same state', async () => {
    const { ReplayController } = await import('../src/data/replay');
    const ev = synthEvents(2000, 3);
    const c = new ReplayController(inst, ev, { id: 'c', label: 'c', hasBook: true });
    c.seek(c.t1);
    const full = await stateHash(c);
    c.seek((c.t0 + c.t1) / 2); // backwards → reset + re-ingest
    expect(c.session.store.length).toBeLessThan(ev.filter((e) => e.k === 't').length);
    c.seek(c.t1);
    expect(await stateHash(c)).toBe(full);
  });

  it('step by trade advances exactly one trade', async () => {
    const { ReplayController } = await import('../src/data/replay');
    const ev = synthEvents(500, 4);
    const c = new ReplayController(inst, ev, { id: 'd', label: 'd', hasBook: true });
    c.step('trade');
    expect(c.session.store.length).toBe(1);
    c.step('trade');
    expect(c.session.store.length).toBe(2);
  });

  it('replay session clock follows event time, not wall clock', async () => {
    const { ReplayController } = await import('../src/data/replay');
    const ev = synthEvents(200, 5);
    const c = new ReplayController(inst, ev, { id: 'e', label: 'e', hasBook: true });
    c.seek(c.t0 + 5000);
    expect(c.session.now()).toBeLessThanOrEqual(c.t0 + 5000);
    expect(c.session.kind).toBe('replay');
  });

  it('jumps by a number of trades and skips empty periods (Sierra Chart Replay)', async () => {
    const { ReplayController } = await import('../src/data/replay');
    const ev = synthEvents(300, 6);
    const c = new ReplayController(inst, ev, { id: 'f', label: 'f', hasBook: true });
    c.step({ trades: 25 });
    expect(c.session.store.length).toBe(25);
    // a 10-minute hole between two trades
    const t0 = 1_000_000;
    const gap = [
      { k: 't' as const, d: { ts: t0, price: 100, size: 1, side: 'buy' as const } },
      { k: 't' as const, d: { ts: t0 + 600_000, price: 101, size: 1, side: 'buy' as const } },
    ];
    const g = new ReplayController(inst, gap, { id: 'g', label: 'g', hasBook: false });
    g.step('trade');
    g.step(1000); // without skipping: one second later, still inside the hole
    expect(g.session.store.length).toBe(1);
    g.setSkipGaps(true);
    g.step(1000); // with skipping: the clock jumps to just before the next event, then advances 1 s
    expect(g.session.store.length).toBe(2);
  });
});

