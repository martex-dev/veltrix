import { describe, it, expect } from 'vitest';
import { lineValueAt, lineCross, BurstTracker, renderTemplate, DEFAULT_TEMPLATE } from '../src/alerts/rules';

describe('line alerts', () => {
  it('evaluates horizontal lines and trend rays (extended right, absent before the start)', () => {
    expect(lineValueAt({ kind: 'hline', t1: 0, p1: 100 }, 999)).toBe(100);
    const ray = { kind: 'ray' as const, t1: 1000, p1: 100, t2: 2000, p2: 110 };
    expect(lineValueAt(ray, 1500)).toBe(105);
    expect(lineValueAt(ray, 3000)).toBe(120); // extended
    expect(Number.isNaN(lineValueAt(ray, 500))).toBe(true);
    // drawn right-to-left gives the same line
    expect(lineValueAt({ kind: 'ray', t1: 2000, p1: 110, t2: 1000, p2: 100 }, 1500)).toBe(105);
  });
  it('detects crossings against the line value at each trade time', () => {
    const ray = { kind: 'ray' as const, t1: 0, p1: 100, t2: 1000, p2: 110 };
    // flat price 104: below the line at t=500 (105)… then the line is at 103 at t=300 — rising line crosses a flat price
    expect(lineCross(ray, { t: 300, p: 102 }, { t: 400, p: 104.5 })).toBe('up'); // 102 < 103, 104.5 ≥ 104
    expect(lineCross(ray, { t: 600, p: 107 }, { t: 700, p: 106 })).toBe('down'); // 107 > 106, 106 ≤ 107
    expect(lineCross(ray, { t: 600, p: 100 }, { t: 700, p: 101 })).toBeNull();
    expect(lineCross({ kind: 'hline', t1: 0, p1: 50 }, { t: 1, p: 49 }, { t: 2, p: 50 })).toBe('up');
  });
});

describe('burst alerts', () => {
  it('absorption: same price and side within the window; one alert per burst', () => {
    const b = new BurstTracker('absorption', 10, 1000);
    expect(b.push(0, 100, 4, -1)).toBeNull();
    expect(b.push(100, 101, 9, -1)).toBeNull(); // other price
    const h = b.push(200, 100, 6, -1)!;
    expect(h).toMatchObject({ type: 'absorption', side: 'Sell', size: 10, price: 100, time: 200 });
    expect(b.push(300, 100, 1, -1)).toBeNull(); // window cleared after firing
    expect(b.push(2000, 100, 9, -1)).toBeNull(); // old volume expired
  });
  it('sweep: across prices with a minimum number of levels', () => {
    const b = new BurstTracker('sweep', 6, 500, 3);
    expect(b.push(0, 100, 3, 1)).toBeNull();
    expect(b.push(10, 101, 3, 1)).toBeNull(); // 6 but only 2 levels
    const h = b.push(20, 102, 1, 1)!;
    expect(h.size).toBe(7);
    expect(h.price).toBeCloseTo((300 + 303 + 102) / 7, 10);
  });
});

describe('alert templates', () => {
  const v = { type: 'Stop', symbol: 'BTCUSDT', exchange: 'BINANCEF', side: 'Buy', size: 50, price: 59321.456, time: 120 };
  it('fills keywords and uses the ${multi} part for aggregated alerts', () => {
    expect(renderTemplate('${sym} ${type} alert: ${side} ${size}', v)).toBe('BTC Stop alert: Buy 50');
    expect(renderTemplate(DEFAULT_TEMPLATE, v)).toBe('Stop Buy alert at BTC: 50 at 59321.46 within 120 ms');
    expect(renderTemplate(DEFAULT_TEMPLATE, { ...v, N: 3 })).toBe('3 × Stop alerts at BTC');
    expect(renderTemplate('${unknown} ${size}', v)).toBe('${unknown} 50');
  });
});
