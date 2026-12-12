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

const utf8 = new TextDecoder();

/** a connection must hold this long before the back-off starts again from the bottom */
const STABLE_MS = 10_000;
/** give up on a handshake after this long (browsers wait minutes) */
const CONNECT_MS = 15_000;

export class ReconnectingWS {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private hostIdx = 0;
  private watchdog: Cancel | null = null;
  private reconnectTimer: Cancel | null = null;
  private connectTimer: Cancel | null = null;
  private openedAt = 0;
  lastMsg = 0;
  messages = 0;
  bytes = 0;
  reconnects = 0;
  status: WsStatus = 'closed';
  /** EWMA of (recv − exchange event time) in ms; includes clock offset */
  latency = NaN;

  constructor(private o: WsOptions) {}

  connect() {
    this.reconnectTimer?.();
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
    ws.binaryType = 'arraybuffer'; // venues that push binary frames (Upbit) are decoded as UTF-8 text
    this.ws = ws;
    this.openedAt = 0;
    // every handler ignores a socket that is no longer the current one
    this.connectTimer?.();
    this.connectTimer = after(() => {
      if (this.ws === ws && !this.openedAt) this.drop(ws);
    }, CONNECT_MS);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.connectTimer?.();
      this.openedAt = Date.now();
      this.lastMsg = Date.now();
      this.setStatus('open');
      this.o.onOpen?.(ws);
      this.startWatchdog();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      const now = Date.now();
      this.lastMsg = now;
      this.messages++;
      const d = typeof ev.data === 'string' ? ev.data : ev.data instanceof ArrayBuffer ? utf8.decode(ev.data) : '';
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
      if (this.ws === ws) this.lost();
    };
  }

  /** abandon a socket that does not answer: waiting for its close event could take another minute */
  private drop(ws: WebSocket) {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    if (this.ws === ws) this.lost();
  }

  private lost() {
    this.stopWatchdog();
    this.connectTimer?.();
    this.ws = null;
    // a server that accepts and drops us at once must not be hammered every half second
    if (this.openedAt && Date.now() - this.openedAt >= STABLE_MS) this.attempt = 0;
    this.hostIdx++;
    this.schedule();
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
        if (this.ws) this.drop(this.ws);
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

  /** plain text frame (venues whose keep-alive is the bare word ping) */
  sendRaw(text: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(text);
  }

  /** drop the connection and open a new one at once (venues that ask clients to reconnect) */
  reconnect() {
    this.close();
    this.open();
  }

  close() {
    this.reconnectTimer?.();
    this.connectTimer?.();
    this.stopWatchdog();
    const ws = this.ws;
    this.ws = null; // before closing, so that its events are ignored
    this.attempt = 0;
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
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
export async function getJSON<T = any>(url: string, opts: FetchOpts = {}): Promise<T> {
  return fetchWithRetry(url, opts, (r) => r.json() as Promise<T>);
}

/** the same as getJSON, for CSV and other text bodies */
export async function getText(url: string, opts: FetchOpts = {}): Promise<string> {
  return fetchWithRetry(url, opts, (r) => r.text());
}

export interface FetchOpts {
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
  /** sent as a JSON POST body (Hyperliquid's info endpoint takes only POST) */
  body?: unknown;
}

/** host of an absolute URL, or of a relative one against the page (the local data relay) */
function hostOf(url: string) {
  const base = typeof location !== 'undefined' ? location.href : 'http://localhost/';
  return new URL(url, base).host;
}

async function fetchWithRetry<T>(url: string, opts: FetchOpts, read: (r: Response) => Promise<T>): Promise<T> {
  const retries = opts.retries ?? 2;
  let lastErr: any;
  for (let a = 0; a <= retries; a++) {
    const host = hostOf(url);
    const wait = (cooldown.get(host) ?? 0) - Date.now();
    if (wait > MAX_WAIT) throw new Error(`rate limited by ${host} for another ${Math.ceil(wait / 1000)} s`);
    if (wait > 0) await sleep(wait + Math.random() * 1000);
    if (opts.signal?.aborted) throw new Error('aborted');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 10_000);
    const onAbort = () => ctl.abort();
    opts.signal?.addEventListener('abort', onAbort);
    try {
      const r = await fetch(url, opts.body === undefined ? { signal: ctl.signal } : { signal: ctl.signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) });
      if (r.status === 429 || r.status === 418) {
        cooldown.set(host, Date.now() + coolMs(r.status, r.headers.get('retry-after')));
        lastErr = new Error(`rate limited by ${host} (${r.status})`);
        continue;
      }
      if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${url}`);
      return await read(r);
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

/**
 * Token bucket for REST weight budgets. Requests are served in the order they came, so that a heavy
 * one is not overtaken for ever by light ones; background work (trade history) waits for the rest.
 */
export class RateLimiter {
  private tokens: number;
  private last = Date.now();
  constructor(private perMinute: number) {
    this.tokens = perMinute;
  }
  private queues: { w: number; go: () => void }[][] = [[], []];
  private turn = 0;
  take(w = 1, background = false): Promise<void> {
    return new Promise((go) => {
      this.queues[background ? 1 : 0].push({ w: Math.min(w, this.perMinute), go });
      this.serve();
    });
  }
  private serve() {
    const turn = ++this.turn; // only the newest wake-up counts
    const now = Date.now();
    this.tokens = Math.min(this.perMinute, this.tokens + ((now - this.last) / 60000) * this.perMinute);
    this.last = now;
    for (;;) {
      const q = this.queues[0].length ? this.queues[0] : this.queues[1];
      if (!q.length) return;
      if (this.tokens < q[0].w) return void sleep(((q[0].w - this.tokens) / this.perMinute) * 60000 + 1).then(() => turn === this.turn && this.serve());
      this.tokens -= q[0].w;
      q.shift()!.go();
    }
  }
}
