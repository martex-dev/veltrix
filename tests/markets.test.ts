import { describe, expect, it } from 'vitest';
import { annualBasis, byClock, contributions, crossRates, monthlyReturns, stat, yearPath } from '../src/engines/seasonality';
import { parseEco } from '../src/data/markets';
import { csvField, tableCsv } from '../src/ui/grab';
import type { Candle } from '../src/core/types';

const DAY = 86_400_000;
const bar = (t: number, o: number, c: number) => ({ t, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 }) as Candle;
const days = (from: number, n: number, f: (i: number, t: number) => number) => Array.from({ length: n }, (_, i) => bar(from + i * DAY, i ? f(i - 1, from + (i - 1) * DAY) : f(0, from), f(i, from + i * DAY)));

describe('seasonality', () => {
  it('summary statistics', () => {
    const s = stat([0.1, -0.1, 0.2, NaN]);
    expect(s.n).toBe(3);
    expect(s.mean).toBeCloseTo(0.2 / 3);
    expect(s.median).toBe(0.1);
    expect(s.hit).toBeCloseTo(2 / 3);
    expect(stat([]).n).toBe(0);
    expect(stat([1, 2]).t).toBeNaN();
  });
  it('month returns use the previous month-end close; the running month stays out of the averages', () => {
    const start = Date.UTC(2024, 0, 1);
    const lvl = (t: number) => 100 * 1.1 ** (new Date(t).getUTCMonth() + 12 * (new Date(t).getUTCFullYear() - 2024));
    const d = days(start, 750, (_, t) => lvl(t));
    const now = start + 749 * DAY; // January 2026
    const r = monthlyReturns(d, now);
    expect(r.rows[0].m[0]).toBeNaN(); // no December 2023
    expect(r.rows[0].m[1]).toBeCloseTo(0.1);
    expect(r.rows[1].m[0]).toBeCloseTo(0.1);
    expect(r.running).toBe('2026-0');
    expect(r.rows[2].m[0]).toBeCloseTo(0.1);
    expect(r.stats[0].n).toBe(1); // 2025 only
    expect(r.stats[5].n).toBe(2);
  });
  it('groups by UTC hour and weekday, leaving the unfinished bar out', () => {
    const mon = Date.UTC(2026, 0, 5); // a Monday
    const c = Array.from({ length: 15 }, (_, i) => bar(mon + i * DAY, 100, i % 7 === 0 ? 101 : 100));
    const w = byClock(c, 'weekday');
    expect(w[0].n).toBe(2); // the third Monday is the last bar
    expect(w[0].mean).toBeCloseTo(0.01);
    expect(w[1].mean).toBe(0);
    expect(byClock([bar(mon + 3_600_000 * 5, 100, 102), bar(mon, 1, 1)], 'hour')[5].mean).toBeCloseTo(0.02);
  });
  it('year path averages complete years only and projects from today', () => {
    const start = Date.UTC(2022, 5, 1);
    const now = Date.UTC(2026, 2, 1, 12);
    const n = Math.floor((now - start) / DAY) + 1;
    const d = days(start, n, (_, t) => {
      const y = new Date(t).getUTCFullYear();
      return 100 + (t - Date.UTC(y, 0, 1)) / DAY; // resets each year
    });
    // each 1 January opens at that day's level
    for (const c of d) if (new Date(c.t).getUTCMonth() === 0 && new Date(c.t).getUTCDate() === 1) c.o = 100;
    const p = yearPath(d, now);
    expect(p.years).toEqual([2023, 2024, 2025]); // 2022 starts in June
    expect(p.avg[0]).toBeCloseTo(0);
    expect(p.avg[30]).toBeCloseTo(0.3);
    expect(p.cur[59]).toBeCloseTo(0.59);
    expect(p.proj[58]).toBeNaN();
    expect(p.proj[59]).toBeCloseTo(p.cur[59]);
    expect(p.proj[364]).toBeGreaterThan(3);
  });
  it('contributions are weights times moves', () => {
    const m = contributions([{ sym: 'A', chg: 0.1, volUsd: 300 }, { sym: 'B', chg: -0.2, volUsd: 100 }]);
    expect(m.total).toBeCloseTo(0.025);
    expect(m.adv).toBe(1);
    expect(m.dec).toBe(1);
    expect(m.rows.reduce((a, r) => a + r.weight, 0)).toBeCloseTo(1);
  });
  it('cross rates and basis', () => {
    const m = crossRates(new Map([['BTC', 100_000], ['ETH', 4000]]), ['BTC', 'ETH', 'XXX']);
    expect(m[0][1]).toBe(25);
    expect(m[1][0]).toBe(0.04);
    expect(m[0][2]).toBeNaN();
    expect(annualBasis(101, 100, 36.5 * DAY)).toBeCloseTo(0.1);
    expect(annualBasis(101, 100, -1)).toBeNaN();
  });
});

describe('economic calendar', () => {
  it('reads dates with their offset, sorts, drops malformed rows', () => {
    const e = parseEco([
      { title: 'CPI', country: 'USD', date: '2026-12-10T08:30:00-05:00', impact: 'High', forecast: '0.2%', previous: '0.3%' },
      { title: 'GDP', country: 'EUR', date: '2026-12-09T10:00:00+00:00', impact: 'weird' },
      { title: 'bad', date: 'x' },
      null,
    ]);
    expect(e.map((x) => x.title)).toEqual(['GDP', 'CPI']);
    expect(e[1].ts).toBe(Date.UTC(2026, 11, 10, 13, 30));
    expect(e[0].impact).toBe('');
    expect(() => parseEco({})).toThrow();
  });
});

describe('table export', () => {
  it('quotes fields and neutralises formulas, but leaves numbers alone', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "x"')).toBe('"say ""x"""');
    expect(csvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvField('-1.5%')).toBe('-1.5%');
    expect(csvField('+12.3')).toBe('+12.3');
    expect(csvField('+cmd|x')).toBe("'+cmd|x");
    expect(tableCsv([['a', 'b'], ['1', '2']])).toBe('a,b\n1,2\n');
  });
});
