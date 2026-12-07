/**
 * Resilient WebSocket: exponential back-off reconnection with jitter, host
 * fail-over, stale-stream watchdog, message/byte counters and a latency
 * estimate (exchange event time vs. local receive time).
 */
import { after, every, type Cancel } from '../core/clock';
export type WsStatus = 'connecting' | 'open' | 'closed' | 'stale';

export interface WsOptions {
  urls: string[]; // fail-over list
  onMessage: (data: any, recvTs: number) => void;
  onOpen?: (ws: WebSocket) => void;
  onStatus?: (s: WsStatus) => void;
  staleMs?: number;
  maxBackoffMs?: number;
  name?: string;
}

export class ReconnectingWS {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private hostIdx = 0;
  private closedByUser = false;
  private watchdog: Cancel | null = null;
  private reconnectTimer: Cancel | null = null;
  lastMsg = 0;
  messages = 0;
  bytes = 0;
  reconnects = 0;
  status: WsStatus = 'closed';
  /** EWMA of (recv − exchange event time) in ms; includes clock offset */
  latency = NaN;

  constructor(private o: WsOptions) {}

  connect() {
    this.closedByUser = false;
    this.open();
  }

  private setStatus(s: WsStatus) {
    this.status = s;
    this.o.onStatus?.(s);
  }

  private open() {
    const url = this.o.urls[this.hostIdx % this.o.urls.length];
    this.setStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.schedule();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.lastMsg = Date.now();
      this.setStatus('open');
      this.o.onOpen?.(ws);
      this.startWatchdog();
    };
    ws.onmessage = (ev) => {
      const now = Date.now();
      this.lastMsg = now;
      this.messages++;
      const d = typeof ev.data === 'string' ? ev.data : '';
      this.bytes += d.length;
      let j: any;
      try {
        j = JSON.parse(d);
      } catch {
        return;
      }
      const et = j?.data?.E ?? j?.E ?? j?.ts;
      if (typeof et === 'number' && et > 1e12) {
        const l = now - et;
        this.latency = isNaN(this.latency) ? l : this.latency * 0.95 + l * 0.05;
      }
      this.o.onMessage(j, now);
    };
    ws.onerror = () => {
      /* onclose follows */
    };
    ws.onclose = () => {
      this.stopWatchdog();
      this.ws = null;
      if (this.closedByUser) {
        this.setStatus('closed');
        return;
      }
      this.hostIdx++;
      this.schedule();
    };
  }

  private schedule() {
    this.setStatus('closed');
    const base = Math.min(this.o.maxBackoffMs ?? 30_000, 500 * 2 ** this.attempt++);
    const delay = base * (0.75 + Math.random() * 0.5);
    this.reconnects++;
    this.reconnectTimer?.();
    this.reconnectTimer = after(() => this.open(), delay);
  }

  private startWatchdog() {
    this.stopWatchdog();
    const stale = this.o.staleMs ?? 30_000;
    this.watchdog = every(() => {
      if (Date.now() - this.lastMsg > stale) {
        this.setStatus('stale');
        try {
          this.ws?.close();
        } catch {
          /* ignore */
        }
      }
    }, Math.min(5000, stale / 2));
  }

  private stopWatchdog() {
    this.watchdog?.();
    this.watchdog = null;
  }

  send(obj: any) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  close() {
    this.closedByUser = true;
    this.reconnectTimer?.();
    this.stopWatchdog();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.setStatus('closed');
  }
}

/** hosts that answered 429 (too many requests) or 418 (temporary ban): no requests until this time */
const cooldown = new Map<string, number>();
const MAX_WAIT = 60_000;

/** ms a host asked us to stay away: its Retry-After, or (the header is often hidden from pages) 20 s, 2 min for a ban */
export function coolMs(status: number, retryAfter: string | null): number {
  const ra = Number(retryAfter ?? NaN);
  return ra > 0 ? ra * 1000 : status === 418 ? 120_000 : 20_000;
}

/**
 * fetch JSON with timeout, retries with back-off, and 429/418 handling: after a "too many requests"
 * EVERY request to that host waits, instead of each one retrying on its own and extending the block.
 */
export async function getJSON<T = any>(url: string, opts: { timeoutMs?: number; retries?: number; signal?: AbortSignal } = {}): Promise<T> {
  const retries = opts.retries ?? 2;
  let lastErr: any;
  for (let a = 0; a <= retries; a++) {
    const host = new URL(url).host;
    const wait = (cooldown.get(host) ?? 0) - Date.now();
    if (wait > MAX_WAIT) throw new Error(`rate limited by ${host} for another ${Math.ceil(wait / 1000)} s`);
    if (wait > 0) await sleep(wait + Math.random() * 1000);
    if (opts.signal?.aborted) throw new Error('aborted');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 10_000);
    const onAbort = () => ctl.abort();
    opts.signal?.addEventListener('abort', onAbort);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (r.status === 429 || r.status === 418) {
        cooldown.set(host, Date.now() + coolMs(r.status, r.headers.get('retry-after')));
        lastErr = new Error(`rate limited by ${host} (${r.status})`);
        continue;
      }
      if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${url}`);
      return (await r.json()) as T;
    } catch (e) {
      lastErr = e;
      if (opts.signal?.aborted) throw e;
      await sleep(400 * 2 ** a);
    } finally {
      clearTimeout(t);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr;
}

export const sleep = (ms: number) => new Promise<void>((r) => void after(r, ms));

/** simple token-bucket limiter for REST weight budgets */
export class RateLimiter {
  private tokens: number;
  private last = Date.now();
  constructor(private perMinute: number) {
    this.tokens = perMinute;
  }
  async take(w = 1) {
    for (;;) {
      const now = Date.now();
      this.tokens = Math.min(this.perMinute, this.tokens + ((now - this.last) / 60000) * this.perMinute);
      this.last = now;
      if (this.tokens >= w) {
        this.tokens -= w;
        return;
      }
      await sleep(((w - this.tokens) / this.perMinute) * 60000);
    }
  }
}
