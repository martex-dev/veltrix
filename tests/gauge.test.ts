import { describe, expect, it } from 'vitest';
import { TradeStore } from '../src/engines/tradeStore';
import { dialScale, gaugeSeries, windowStat } from '../src/engines/gauge';

const store = () => {
  const s = new TradeStore(1000);
  // one buy of 2 and one sell of 1 per second for 20 s, price rising
  for (let i = 0; i < 20; i++) {
    s.push({ ts: 100_000 + i * 1000, price: 100 + i, size: 2, side: 'buy' });
    s.push({ ts: 100_500 + i * 1000, price: 100 + i, size: 1, side: 'sell' });
  }
  return s;
};

describe('speed gauges', () => {
  it('window statistics', () => {
    const s = store();
    const w = (k: any) => windowStat(s, k, 110_000, 115_000);
    expect(w('ticks')).toBe(10);
    expect(w('volume')).toBe(15);
    expect(w('askVol')).toBe(10);
    expect(w('bidVol')).toBe(5);
    expect(w('delta')).toBe(5);
    expect(w('range')).toBe(4);
    expect(w('move')).toBe(4);
    expect(windowStat(s, 'volume', 999_999)).toBe(0);
    expect(windowStat(s, 'dom', 0)).toBeNaN();
  });
  it('the series covers only time the tape covers', () => {
    const x = gaugeSeries(store(), 'volume', 5, 119_500, 300);
    expect(x).toHaveLength(15); // ends from 105 500 to 119 500
    expect(x.slice(0, -1).every((v) => v === 15)).toBe(true);
    expect(gaugeSeries(new TradeStore(10), 'volume', 5, 119_500, 300)).toEqual([]);
  });
  it('scale ignores sign, is never zero', () => {
    expect(dialScale([1, -5, 2, NaN])).toBe(5);
    expect(dialScale([0, 0])).toBe(1);
    expect(dialScale([])).toBe(1);
    expect(dialScale(Array.from({ length: 1000 }, (_, i) => (i === 0 ? 1e9 : 1)))).toBe(1);
  });
});
