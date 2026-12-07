/** The reconnecting WebSocket against a scripted exchange (fake sockets, fake clock). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ReconnectingWS } from '../src/data/ws';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen?: () => void;
  onmessage?: (e: any) => void;
  onclose?: () => void;
  onerror?: () => void;
  at = Date.now();
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.closed = true; // like a dead network: no close event
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  say(o: any) {
    this.onmessage?.({ data: typeof o === 'string' ? o : JSON.stringify(o) });
  }
  die() {
    this.readyState = 3;
    this.onclose?.();
  }
}
const socks = FakeSocket.all;
const last = () => socks[socks.length - 1];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  vi.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter
  vi.stubGlobal('WebSocket', FakeSocket);
  socks.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const make = (o: any = {}) => {
  const got: any[] = [],
    status: string[] = [];
  const ws = new ReconnectingWS({ urls: ['wss://a', 'wss://b'], onMessage: (m) => got.push(m), onStatus: (s) => status.push(s), onOpen: (s) => s.send('sub'), ...o });
  ws.connect();
  return { ws, got, status };
};

describe('reconnecting WebSocket', () => {
  it('re-subscribes on every connection and alternates hosts', async () => {
    const { ws, got } = make();
    last().open();
    last().say({ n: 1 });
    last().say('not json');
    last().die();
    await vi.advanceTimersByTimeAsync(600);
    expect(socks.map((s) => s.url)).toEqual(['wss://a', 'wss://b']);
    last().open();
    last().say({ n: 2 });
    expect(socks.map((s) => s.sent)).toEqual([['sub'], ['sub']]);
    expect(got).toEqual([{ n: 1 }, { n: 2 }]);
    expect(ws.reconnects).toBe(1);
  });

  it('backs off 0.5, 1, 2 … up to the maximum', async () => {
    make({ maxBackoffMs: 4000 });
    const t: number[] = [];
    for (let i = 0; i < 6; i++) {
      const t0 = Date.now();
      const n = socks.length;
      last().die();
      while (socks.length === n) await vi.advanceTimersByTimeAsync(50);
      t.push(Date.now() - t0);
    }
    expect(t).toEqual([500, 1000, 2000, 4000, 4000, 4000]);
  });

  it('a server that accepts and drops at once is not hammered; a stable connection starts over', async () => {
    make();
    const dropAfter = async (ms: number) => {
      last().open();
      await vi.advanceTimersByTimeAsync(ms);
      const t0 = Date.now(),
        n = socks.length;
      last().die();
      while (socks.length === n) await vi.advanceTimersByTimeAsync(50);
      return Date.now() - t0;
    };
    expect([await dropAfter(10), await dropAfter(10), await dropAfter(10)]).toEqual([500, 1000, 2000]);
    expect(await dropAfter(11_000)).toBe(500);
  });

  it('a silent stream is replaced although its close event never comes, and the old socket can no longer speak', async () => {
    const { got, status } = make({ staleMs: 10_000 });
    const old = last();
    old.open();
    old.say({ n: 1 });
    await vi.advanceTimersByTimeAsync(16_000);
    expect(old.closed).toBe(true);
    expect(status).toContain('stale');
    expect(socks).toHaveLength(2);
    last().open();
    old.say({ n: 'late' });
    old.die(); // the close event arrives a minute late: must not tear down the new connection
    await vi.advanceTimersByTimeAsync(3000);
    last().say({ n: 2 });
    expect(got).toEqual([{ n: 1 }, { n: 2 }]);
    expect(socks).toHaveLength(2);
  });

  it('a handshake that hangs is abandoned after 15 s', async () => {
    make();
    await vi.advanceTimersByTimeAsync(14_900);
    expect(socks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(socks).toHaveLength(2);
  });

  it('closing is final: no reconnect, also while one was pending', async () => {
    const a = make();
    last().open();
    a.ws.close();
    last().die();
    const b = make();
    last().die();
    b.ws.close();
    const n = socks.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(socks).toHaveLength(n);
    expect(a.ws.status).toBe('closed');
  });

  it('measures latency from exchange time stamps', () => {
    const { ws } = make();
    last().open();
    last().say({ E: Date.now() - 80 });
    expect(ws.latency).toBe(80);
    last().say({ data: { E: Date.now() - 100 } });
    expect(ws.latency).toBeCloseTo(81, 9);
  });
});
