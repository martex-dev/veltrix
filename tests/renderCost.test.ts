/**
 * Session 15 render-cost work: bounded top-of-book selection (must equal a full sort) and the
 * per-panel render statistics arithmetic.
 */
import { describe, it, expect } from 'vitest';
import { topLevels, OrderBook } from '../src/engines/orderbook';
import { DomEngine } from '../src/engines/dom';
import { renderRates } from '../src/ui/renderStats';

const full = (m: Map<number, number>, side: 1 | -1, n: number, bound?: number) =>
  [...m.entries()]
    .filter(([p]) => bound === undefined || (side === 1 ? p <= bound : p >= bound))
    .sort((a, b) => (side === 1 ? b[0] - a[0] : a[0] - b[0]))
    .slice(0, n);

describe('topLevels (bounded selection)', () => {
  it('matches a full sort for random books, both sides, with and without a bound', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let trial = 0; trial < 200; trial++) {
      const m = new Map<number, number>();
      const len = Math.floor(rnd() * 300);
      for (let i = 0; i < len; i++) m.set(Math.floor(rnd() * 1000), +(rnd() * 5).toFixed(3));
      const side: 1 | -1 = rnd() < 0.5 ? 1 : -1;
      const n = 1 + Math.floor(rnd() * 70); // crosses the n > 64 fallback
      const bound = rnd() < 0.5 ? Math.floor(rnd() * 1000) : undefined;
      expect(topLevels(m, side, n, bound)).toEqual(full(m, side, n, bound));
    }
    expect(topLevels(new Map([[1, 1]]), 1, 0)).toEqual([]);
  });

  it('OrderBook.top and DOM power meters keep their results', () => {
    const b = new OrderBook(1);
    b.loadSnapshot({ ts: 0, bids: [[99, 1], [98, 2], [97, 3], [90, 9]], asks: [[101, 4], [102, 5], [110, 1]] });
    expect(b.top(1, 2)).toEqual([[99, 1], [98, 2]]);
    expect(b.top(-1, 5)).toEqual([[101, 4], [102, 5], [110, 1]]);
    const pm = new DomEngine().powerMeters(b, 3);
    expect([pm.depthBid, pm.depthAsk]).toEqual([6, 10]);
  });
});

describe('render statistics', () => {
  it('rates are differences between cumulative snapshots; idle panels are omitted', () => {
    const r = renderRates({ A: { draws: 10, ms: 20 }, B: { draws: 5, ms: 5 } }, { A: { draws: 30, ms: 80 }, B: { draws: 5, ms: 5 }, C: { draws: 4, ms: 2 } }, 2);
    expect(r).toEqual([
      { panel: 'A', drawsPerSec: 10, msPerSec: 30, avgMs: 3 },
      { panel: 'C', drawsPerSec: 2, msPerSec: 1, avgMs: 0.5 },
    ]);
  });
});
