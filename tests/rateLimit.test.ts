/** Being told "too many requests": wait as a whole, report a reason, keep what was already downloaded. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getJSON, coolMs } from '../src/data/ws';
import { backfillTrades } from '../src/data/binance';

const reply = (status: number, body: any = {}, headers: Record<string, string> = {}) => ({ status, ok: status < 400, statusText: '', headers: new Headers(headers), json: async () => body });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('rate limiting', () => {
  it('waits as long as asked, or a safe default when the header is hidden', () => {
    expect(coolMs(429, '7')).toBe(7000);
    expect(coolMs(429, null)).toBe(20_000);
    expect(coolMs(418, null)).toBe(120_000);
    expect(coolMs(429, 'soon')).toBe(20_000);
  });

  it('after a 429 every request to that host waits; other hosts do not', async () => {
    const calls: [number, string][] = [];
    let limited = true;
    const t0 = Date.now();
    vi.stubGlobal('fetch', async (u: string) => {
      calls.push([Date.now() - t0, u]);
      if (u.includes('a.test') && limited) {
        limited = false;
        return reply(429, {}, { 'retry-after': '10' });
      }
      return reply(200, { ok: u });
    });
    const p1 = getJSON('https://a.test/1');
    await vi.advanceTimersByTimeAsync(10);
    const p2 = getJSON('https://a.test/2');
    const p3 = getJSON('https://b.test/3');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await Promise.all([p1, p2, p3])).toEqual([{ ok: 'https://a.test/1' }, { ok: 'https://a.test/2' }, { ok: 'https://b.test/3' }]);
    const a = calls.filter(([, u]) => u.includes('a.test'));
    expect(a).toHaveLength(3);
    expect(a[1][0]).toBeGreaterThanOrEqual(10_000);
    expect(a[2][0]).toBeGreaterThanOrEqual(10_000);
    expect(calls.find(([, u]) => u.includes('b.test'))![0]).toBeLessThan(100);
  });

  it('gives a reason when it stays limited, and does not send requests during a ban', async () => {
    const f = vi.fn(async () => reply(418));
    vi.stubGlobal('fetch', f);
    const p = getJSON('https://c.test/x').catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(String(await p)).toMatch(/rate limited by c\.test/);
    expect(f).toHaveBeenCalledTimes(1);
    const q = getJSON('https://c.test/y').catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(String(await q)).toMatch(/another \d+ s/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('a trade backfill that is cut off keeps the newest, gap-free part', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let n = 0;
    vi.stubGlobal('fetch', async (u: string) => {
      if (++n > 3) return reply(500);
      const from = +new URL(u).searchParams.get('fromId')!;
      return reply(200, Array.from({ length: 1000 }, (_, k) => ({ a: from + k, T: 1_000_000 + from + k, p: '1', q: '1', m: false })));
    });
    const p = backfillTrades('BINANCEF:TESTUSDT', 100_000, 0, 50);
    await vi.advanceTimersByTimeAsync(30_000);
    const t = await p;
    expect(t.map((x) => x.id)).toEqual(Array.from({ length: 3000 }, (_, k) => 97_000 + k));
    vi.stubGlobal('fetch', async () => reply(500));
    const none = backfillTrades('BINANCEF:TESTUSDT', 100_000, 0, 50).catch((e) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await none).toBeInstanceOf(Error);
  });
});
