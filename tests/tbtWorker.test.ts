import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import type { Instrument } from '../src/core/types';
import type { RecEvent, RecSession } from '../src/data/recorder';

const inst: Instrument = { id: 'TEST:XYZ', exchange: 't', symbol: 'XYZ', base: 'X', quote: 'USD', type: 'perp', tickSize: 1, lotSize: 0.001, multiplier: 1 };
// no network in tests: the worker resolves instruments through this mock
vi.mock('../src/data/instruments', async (orig) => ({ ...(await orig<any>()), getInstrument: async () => inst }));

const { handle } = await import('../src/quant/tbtWorker');
const { saveSession } = await import('../src/data/recorder');
const { runTickBacktest, TICK_STRATEGIES } = await import('../src/quant/tickBacktest');

function events(n: number): RecEvent[] {
  const ev: RecEvent[] = [{ k: 's', d: { ts: 0, bids: Array.from({ length: 20 }, (_, i) => [999 - i, 5] as [number, number]), asks: Array.from({ length: 20 }, (_, i) => [1001 + i, 5] as [number, number]) } }];
  let px = 1000;
  for (let i = 1; i <= n; i++) {
    const up = (i * 7919) % 10 < 6;
    px += up ? 1 : -1;
    ev.push({ k: 't', d: { ts: i * 100, price: px, size: 1 + ((i * 31) % 5) / 5, side: up ? 'buy' : 'sell' } });
    ev.push({ k: 'd', d: { ts: i * 100, bids: [[px - 1, 5]], asks: [[px + 1, 5]] } });
  }
  return ev;
}

describe('tick-backtest worker handler', () => {
  it('loads a recording itself and returns the same result as an in-thread run', async () => {
    const ev = events(4000);
    const meta: RecSession = { id: 'TEST:XYZ@1', instrument: 'TEST:XYZ', tick: 1, start: 0, end: 400_000, events: ev.length, trades: 4000, hasBook: true, source: 'live-recording' };
    await saveSession(meta, ev);
    const cfg = { spec: { type: 'tick' as const, value: 50 }, qty: 1, group: 1 };
    const msgs: string[] = [];
    const { out } = await handle({ id: 1, kind: 'run', source: { kind: 'recording', id: meta.id }, strat: 'stacked-imbalance', cfg, params: {} }, (m) => msgs.push(m));
    const direct = await runTickBacktest(inst, ev, TICK_STRATEGIES['stacked-imbalance'](), cfg, {});
    expect(out.equity).toEqual(direct.equity);
    expect(out.tradeStats.count).toBe(direct.tradeStats.count);
    expect(msgs[0]).toBe('loading recording…');
    // second job on the same source reuses the cached events (no reload message)
    const msgs2: string[] = [];
    const sw = await handle({ id: 2, kind: 'sweep', source: { kind: 'recording', id: meta.id }, strat: 'stacked-imbalance', cfg, params: {}, axes: [{ key: 'stack', values: [2, 3] }] }, (m) => msgs2.push(m));
    expect(sw.out).toHaveLength(2);
    expect(msgs2.includes('loading recording…')).toBe(false);
    // batch over every recording of the instrument
    const b = await handle({ id: 3, kind: 'batch', source: { kind: 'recording', id: '' }, strat: 'stacked-imbalance', cfg, params: {}, instrument: 'TEST:XYZ' }, () => {});
    expect(b.out.rows).toHaveLength(1);
    expect(b.out.rows[0].trades).toBe(direct.tradeStats.count);
  });

  it('reports unknown strategies and missing recordings as errors', async () => {
    await expect(handle({ id: 4, kind: 'run', source: { kind: 'recording', id: 'nope' }, strat: 'stacked-imbalance', cfg: {}, params: {} }, () => {})).rejects.toThrow('recording not found');
    await expect(handle({ id: 5, kind: 'run', source: { kind: 'recording', id: 'nope' }, strat: 'bogus', cfg: {}, params: {} }, () => {})).rejects.toThrow('unknown strategy');
  });
});
