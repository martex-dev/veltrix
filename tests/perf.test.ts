/**
 * Performance benchmarks (throughput floors are deliberately conservative so the
 * suite is stable on slow machines; the measured numbers are printed).
 * Target from the brief: never freeze under fast markets — live BTC perps peak
 * at a few thousand events/s, so the ingest path must sustain ≫ 10k events/s.
 */
import { describe, it, expect } from 'vitest';
import { MarketSession } from '../src/data/session';
import { FootprintEngine, diagonalImbalances, stackedImbalances } from '../src/engines/footprint';
import { profileFromTrades } from '../src/engines/profile';
import { rng } from '../src/quant/stats';
import type { Instrument } from '../src/core/types';

const inst: Instrument = { id: 'PERF:BTC', exchange: 'test', symbol: 'BTC', base: 'BTC', quote: 'USDT', type: 'perp', tickSize: 0.1, lotSize: 0.001, multiplier: 1 };

function makeSession(levels = 500) {
  const s = new MarketSession(inst, 'replay');
  const bids: [number, number][] = [],
    asks: [number, number][] = [];
  for (let i = 1; i <= levels; i++) {
    bids.push([+(60000 - i * 0.1).toFixed(1), 1 + (i % 7)]);
    asks.push([+(60000 + i * 0.1).toFixed(1), 1 + (i % 5)]);
  }
  s.ingestSnapshot({ ts: 0, bids, asks });
  return s;
}

describe('performance', () => {
  it('session ingest sustains > 20k mixed events/s (trades + 100 ms depth diffs)', () => {
    const s = makeSession();
    const r = rng(1);
    let px = 60000,
      ts = 0;
    const N = 200_000;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      ts += 1;
      if (i % 4 === 0) {
        const off = Math.ceil(r() * 50) * 0.1;
        s.ingestDiff({ ts, bids: [[+(px - off).toFixed(1), r() * 5], [+(px - off - 0.5).toFixed(1), r() * 3]], asks: [[+(px + off).toFixed(1), r() * 5]] });
      } else {
        px += (r() < 0.5 ? -1 : 1) * 0.1;
        s.ingestTrade({ ts, price: +px.toFixed(1), size: r() * 0.5, side: r() < 0.5 ? 'buy' : 'sell' });
      }
    }
    const ms = performance.now() - t0;
    const rate = N / (ms / 1000);
    console.log(`[perf] session ingest: ${N.toLocaleString()} events in ${ms.toFixed(0)} ms → ${Math.round(rate).toLocaleString()} events/s`);
    expect(rate).toBeGreaterThan(20_000);
    expect(s.store.length).toBe(150_000);
  });

  it('footprint rebuild of 500k trades with imbalance analysis < 3 s', () => {
    const s = new MarketSession(inst, 'replay');
    const r = rng(2);
    let px = 60000;
    for (let i = 0; i < 500_000; i++) {
      px += (r() < 0.5 ? -1 : 1) * 0.1;
      s.store.push({ ts: i * 5, price: +px.toFixed(1), size: r(), side: r() < 0.5 ? 'buy' : 'sell' });
    }
    const t0 = performance.now();
    const f = new FootprintEngine({ spec: { type: 'time', value: 60_000 }, tick: 0.1, group: 10 });
    f.rebuild(s.store);
    let zones = 0;
    for (const b of f.bars) zones += stackedImbalances(diagonalImbalances(b, { ratio: 3, minVol: 0, zerosAsOnes: false, step: 10 }), 3, 10).length;
    const ms = performance.now() - t0;
    console.log(`[perf] footprint rebuild 500k trades → ${f.bars.length} bars, ${zones} zones in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
  });

  it('volume profile over 500k trades < 1 s', () => {
    const s = new MarketSession(inst, 'replay');
    const r = rng(3);
    let px = 60000;
    for (let i = 0; i < 500_000; i++) {
      px += (r() < 0.5 ? -1 : 1) * 0.1;
      s.store.push({ ts: i, price: +px.toFixed(1), size: r(), side: 'buy' });
    }
    const t0 = performance.now();
    const vp = profileFromTrades(s.store, 0, 1e9, 0.1, 5, 0.7);
    const ms = performance.now() - t0;
    console.log(`[perf] volume profile 500k trades → ${vp.rows.size} rows in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(1000);
  });

  it('heatmap sampling of a 1000-level book < 1 ms per column', () => {
    const s = makeSession(1000);
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) s.heat.sample(s.book, i * 250);
    const per = (performance.now() - t0) / 2000;
    console.log(`[perf] heatmap sample (2000 levels): ${(per * 1000).toFixed(0)} µs/column`);
    expect(per).toBeLessThan(1);
  });
});
