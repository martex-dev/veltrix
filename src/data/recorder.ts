/**
 * Market-data recorder & replay store (IndexedDB).
 *
 * Records the exact normalised event stream a MarketSession consumed —
 * trades, validated depth snapshots and diffs — in arrival order, chunked.
 * Replaying the same events through a fresh session reproduces identical
 * engine state (determinism verified in tests/replay.test.ts).
 */
import { every, type Cancel } from '../core/clock';
import type { DepthDiff, DepthSnapshot, Trade } from '../core/types';

/** t trade · s book snapshot · d book change · q best bid/ask */
export type RecEvent = { k: 't'; d: Trade & { id?: number | string } } | { k: 's'; d: DepthSnapshot } | { k: 'd'; d: DepthDiff } | { k: 'q'; d: { ts: number; bid: number; ask: number } };

export interface RecSession {
  id: string;
  instrument: string;
  tick: number;
  start: number;
  end: number;
  events: number;
  trades: number;
  hasBook: boolean;
  source: 'live-recording' | 'rest-trades';
  note?: string;
}

const DB = 'veltrix-rec';
const VER = 1;

let conn: Promise<IDBDatabase> | null = null;
/** one connection for the whole run (a recording writes every 2 s) */
function db(): Promise<IDBDatabase> {
  conn ??= openDb().catch((e) => {
    conn = null;
    throw e;
  });
  return conn;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: ['sid', 'n'] });
    };
    r.onsuccess = () => {
      const d = r.result;
      d.onclose = () => (conn = null);
      d.onversionchange = () => (d.close(), (conn = null));
      res(d);
    };
    r.onerror = () => rej(r.error);
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((res, rej) => {
        const t = d.transaction(store, mode);
        const s = t.objectStore(store);
        const r = fn(s);
        t.oncomplete = () => res(r ? (r as IDBRequest<T>).result : (undefined as T));
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error ?? new Error('storage transaction aborted')); // e.g. disk quota
      }),
  );
}

export class Recorder {
  private buf: RecEvent[] = [];
  private n = 0;
  meta: RecSession;
  private timer: Cancel | null = null;
  active = true;
  /** set when storing failed: recording has stopped, what was stored before is intact */
  error = '';
  private chain: Promise<void> = Promise.resolve();

  constructor(
    instrument: string,
    tick: number,
    source: RecSession['source'] = 'live-recording',
    private write: (meta: RecSession, n: number, ev: RecEvent[]) => Promise<void> = writeChunk,
  ) {
    const now = Date.now();
    this.meta = { id: `${instrument}@${now}`, instrument, tick, start: now, end: now, events: 0, trades: 0, hasBook: false, source };
    this.timer = every(() => void this.flush(), 2000);
  }

  push(e: RecEvent) {
    if (!this.active) return;
    this.buf.push(e);
    this.meta.events++;
    if (e.k === 't') {
      this.meta.trades++;
      this.meta.end = Math.max(this.meta.end, e.d.ts);
    } else if (e.k !== 'q') this.meta.hasBook = true;
    if (this.buf.length >= 5000) this.flush();
  }

  /**
   * Store what was buffered, one chunk at a time. After a failed write nothing more is stored: a
   * recording with a hole would replay a wrong order book, one that ends early is still correct.
   */
  flush(): Promise<void> {
    if (this.buf.length && !this.error) {
      const chunk = this.buf;
      const meta = { ...this.meta };
      this.buf = [];
      const n = this.n++;
      this.chain = this.chain.then(async () => {
        if (this.error) return;
        try {
          await this.write(meta, n, chunk);
        } catch (e: any) {
          this.error = String(e?.message || e?.name || e);
          this.active = false;
          this.timer?.();
          console.warn('[recorder] stopped: write failed', e);
        }
      });
    }
    return this.chain;
  }

  async stop() {
    this.active = false;
    this.timer?.();
    await this.flush();
  }
}

async function writeChunk(meta: RecSession, n: number, ev: RecEvent[]) {
  await tx('chunks', 'readwrite', (s) => s.put({ sid: meta.id, n, ev }));
  await tx('sessions', 'readwrite', (s) => s.put(meta));
}

export async function listSessions(): Promise<RecSession[]> {
  const all = await tx<RecSession[]>('sessions', 'readonly', (s) => s.getAll());
  return (all ?? []).sort((a, b) => b.start - a.start);
}

export async function loadEvents(sid: string): Promise<RecEvent[]> {
  const chunks = await tx<any[]>('chunks', 'readonly', (s) => s.getAll(IDBKeyRange.bound([sid, 0], [sid, Number.MAX_SAFE_INTEGER])));
  return (chunks ?? []).sort((a, b) => a.n - b.n).flatMap((c) => c.ev);
}

export async function deleteSession(sid: string) {
  await tx('sessions', 'readwrite', (s) => s.delete(sid));
  await tx('chunks', 'readwrite', (s) => s.delete(IDBKeyRange.bound([sid, 0], [sid, Number.MAX_SAFE_INTEGER])));
}

export async function saveSession(meta: RecSession, events: RecEvent[]) {
  for (let i = 0, n = 0; i < events.length; i += 5000, n++) await tx('chunks', 'readwrite', (s) => s.put({ sid: meta.id, n, ev: events.slice(i, i + 5000) }));
  await tx('sessions', 'readwrite', (s) => s.put(meta));
}

/** event timestamp for the replay clock */
export function evTs(e: RecEvent) {
  return e.d.ts;
}
