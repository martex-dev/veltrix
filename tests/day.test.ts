import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/alerts/alerts', () => ({ notify: () => {}, speak: () => {} }));
import { dayOverview, stopRisk } from '../src/paper/day';
import { dueReminders, reminderText } from '../src/alerts/eco';
import type { PaperOrder } from '../src/paper/engine';

const ord = (o: Partial<PaperOrder>): PaperOrder => ({ id: 1, ts: 0, symbol: 'X', side: 'sell', type: 'stop', qty: 1, filled: 0, avgPx: 0, reduceOnly: true, postOnly: false, tif: 'GTC', status: 'pending-trigger', fees: 0, ...o });

describe('what the stops risk', () => {
  const long = { symbol: 'X', qty: 2, avgPx: 100 };
  it('adds the stops up, nearest first, to the size of the position', () => {
    expect(stopRisk(long, [ord({ stopPx: 95 })])).toEqual({ atStop: -5, covered: 1, naked: 1 });
    expect(stopRisk(long, [ord({ stopPx: 90, qty: 5 }), ord({ stopPx: 98, qty: 1 })])).toEqual({ atStop: -12, covered: 2, naked: 0 });
    expect(stopRisk(long, [ord({ stopPx: 104, qty: 2 })]).atStop).toBe(8);
  });
  it('ignores other markets, entries, targets and dead orders', () => {
    const none = [ord({ stopPx: 95, symbol: 'Y' }), ord({ stopPx: 105, side: 'buy' }), ord({ type: 'limit', price: 110 }), ord({ stopPx: 95, status: 'cancelled' }), ord({ stopPx: 95, filled: 1 })];
    expect(stopRisk(long, none)).toEqual({ atStop: 0, covered: 0, naked: 2 });
  });
  it('works for shorts', () => {
    expect(stopRisk({ symbol: 'X', qty: -2, avgPx: 100 }, [ord({ side: 'buy', stopPx: 103, qty: 2 })])).toEqual({ atStop: -6, covered: 2, naked: 0 });
  });
});

describe('day overview', () => {
  const D = 86_400_000;
  it('counts only today', () => {
    const r = dayOverview(
      {
        equity: 1040,
        dayStartEquity: 1000,
        maxDailyLoss: 100,
        open: 15,
        curve: [{ ts: D - 5, eq: 5000 }, { ts: D + 5, eq: 1070 }, { ts: D + 10, eq: 990 }],
        fills: [{ ts: D - 1, realized: 500, fee: 1 }, { ts: D + 1, realized: 0, fee: 2 }, { ts: D + 2, realized: 30, fee: 2 }],
      },
      D + 100,
    );
    expect(r).toMatchObject({ start: D, day: 40, closed: 26, fees: 4, trades: 2, open: 15, room: 140, peak: 70, givenBack: 30 });
    expect(r.curve.map((x) => x.v)).toEqual([70, -10, 40]);
  });
  it('has no room left past the limit, and endless room without one', () => {
    const base = { equity: 850, dayStartEquity: 1000, curve: [], fills: [], open: 0 };
    expect(dayOverview({ ...base, maxDailyLoss: 100 }, D).room).toBe(0);
    expect(dayOverview({ ...base, maxDailyLoss: 0 }, D).room).toBe(Infinity);
  });
});

describe('release reminders', () => {
  const T = 100 * 60_000;
  const ev = (o = {}) => ({ ts: T, title: 'CPI m/m', country: 'USD', impact: 'High' as const, forecast: '0.3%', previous: '', ...o });
  const cfg = { impact: ['High'], usdOnly: true };
  it('come five minutes before, one minute before and at the release, once each', () => {
    const all: number[] = [];
    for (let t = T - 400_000; t < T + 60_000; t += 5000) all.push(...dueReminders([ev()], t, t + 5000, cfg).map((r) => r.lead));
    expect(all).toEqual([5, 1, 0]);
  });
  it('join releases of the same minute and skip what was not asked for', () => {
    const r = dueReminders([ev(), ev({ title: 'Core CPI', forecast: '' }), ev({ country: 'EUR' }), ev({ impact: 'Low' })], T - 1, T, cfg);
    expect(r).toHaveLength(1);
    expect(reminderText(r[0])).toBe('USD CPI m/m (forecast 0.3%), USD Core CPI: due now');
    expect(reminderText({ ...r[0], lead: 5 })).toMatch(/in 5 minutes$/);
    expect(reminderText({ ...r[0], lead: 1 })).toMatch(/in 1 minute$/);
    expect(dueReminders([ev({ country: 'EUR' })], T - 1, T, { ...cfg, usdOnly: false })).toHaveLength(1);
  });
});
