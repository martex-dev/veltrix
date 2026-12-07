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

export type RecEvent = { k: 't'; d: Trade & { id?: number | string } } | { k: 's'; d: DepthSnapshot } | { k: 'd'; d: DepthDiff };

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

function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: ['sid', 'n'] });
    };
    r.onsuccess = () => res(r.result);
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
      }),
  );
}

export class Recorder {
  private buf: RecEvent[] = [];
  private n = 0;
  meta: RecSession;
  private timer: Cancel | null = null;
  active = true;

  constructor(instrument: string, tick: number, source: RecSession['source'] = 'live-recording') {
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
    } else this.meta.hasBook = true;
    if (this.buf.length >= 5000) this.flush();
  }

  async flush() {
    if (!this.buf.length) return;
    const chunk = this.buf;
    this.buf = [];
    const n = this.n++;
    try {
      await tx('chunks', 'readwrite', (s) => s.put({ sid: this.meta.id, n, ev: chunk }));
      await tx('sessions', 'readwrite', (s) => s.put({ ...this.meta }));
    } catch (e) {
      console.warn('[recorder] write failed', e);
    }
  }

  async stop() {
    this.active = false;
    this.timer?.();
    await this.flush();
  }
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
