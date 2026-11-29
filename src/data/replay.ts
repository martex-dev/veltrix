/**
 * Replay engine (Bookmap record & replay, MotiveWave Replay Mode, DeepDom Replay).
 *
 * A replay feeds recorded events into a dedicated MarketSession of kind
 * 'replay' through the same ingest path as live data. Seeking backwards
 * resets the session and re-ingests from the start (deterministic: identical
 * inputs → identical state). Speed scales a virtual clock; `step` advances
 * one event / one trade / one second.
 *
 * Sources:
 *  - local recordings (trades + order book) — full fidelity
 *  - REST historical trades (any past window) — TRADES ONLY; the session is
 *    flagged so heatmap/DOM panels show "no historical order book".
 */
import type { Instrument, Trade } from '../core/types';
import { MarketSession, sessions } from './session';
import { evTs, loadEvents, type RecEvent, type RecSession } from './recorder';
import { parseId } from './binance';
import { getInstrument, venueOf } from './instruments';
import { getJSON } from './ws';
import { provenance } from './provenance';

export class ReplayController {
  session: MarketSession;
  events: RecEvent[];
  idx = 0;
  speed = 1;
  /** Sierra Chart Replay "Skip Empty Periods": jump over gaps ≥ 65 s between events while playing */
  skipGaps = false;
  static readonly GAP_MS = 65_000;
  playing = false;
  private raf: any = null;
  private lastWall = 0;
  private vt = 0; // virtual time
  t0: number;
  t1: number;
  hasBook: boolean;
  version = 0;

  constructor(inst: Instrument, events: RecEvent[], public meta: { id: string; label: string; hasBook: boolean }) {
    this.events = events;
    this.t0 = events.length ? evTs(events[0]) : 0;
    this.t1 = events.length ? evTs(events[events.length - 1]) : 0;
    this.vt = this.t0;
    this.hasBook = meta.hasBook;
    const rid = `REPLAY:${inst.symbol}`;
    this.session = new MarketSession({ ...inst, id: rid }, 'replay');
    provenance.register({ key: `${rid}:replay`, source: meta.hasBook ? 'Local recording (IndexedDB)' : 'REST historical trades', exchange: inst.exchange, instrument: inst.symbol, dataType: meta.hasBook ? 'Trades + L2 book (recorded)' : 'Trades only', kind: 'replay', tsPrecision: 'ms', updateFrequency: 'replay clock', coverage: `${new Date(this.t0).toISOString()} → ${new Date(this.t1).toISOString()}`, limitations: meta.hasBook ? [] : ['NO historical order book exists for this window — heatmap and DOM depth are unavailable'], status: 'ok' });
    sessions.put(this.session);
  }

  get progress() {
    return this.t1 > this.t0 ? (this.vt - this.t0) / (this.t1 - this.t0) : 0;
  }
  get time() {
    return this.vt;
  }

  play() {
    if (this.playing) return;
    if (this.idx >= this.events.length) this.seek(this.t0);
    this.playing = true;
    this.lastWall = performance.now();
    const loop = () => {
      if (!this.playing) return;
      const now = performance.now();
      const dt = (now - this.lastWall) * this.speed;
      this.lastWall = now;
      this.skipGap();
      this.advanceTo(this.vt + dt);
      if (this.idx >= this.events.length) this.pause();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    this.version++;
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.version++;
  }

  /** if the next event is ≥ GAP_MS ahead of the replay clock, move the clock to just before it */
  private skipGap() {
    if (!this.skipGaps || this.idx >= this.events.length) return false;
    const nt = evTs(this.events[this.idx]);
    if (nt - this.vt < ReplayController.GAP_MS) return false;
    this.vt = nt - 1;
    return true;
  }

  setSkipGaps(on: boolean) {
    this.skipGaps = on;
    this.version++;
  }

  setSpeed(s: number) {
    this.speed = s;
    this.version++;
  }

  private advanceTo(t: number) {
    let n = 0;
    while (this.idx < this.events.length && evTs(this.events[this.idx]) <= t) {
      this.session.ingest(this.events[this.idx++]);
      if (++n > 200_000) break; // keep the frame responsive at extreme speeds
    }
    this.vt = Math.min(t, this.t1);
    this.session.tick();
    this.version++;
  }

  /** step: 'event' | 'trade' | ms | { trades: n } (Sierra "jump by number of trades") */
  step(what: 'event' | 'trade' | number | { trades: number }) {
    this.pause();
    if (typeof what === 'object') {
      let left = Math.max(1, Math.floor(what.trades));
      while (this.idx < this.events.length && left > 0) {
        const e = this.events[this.idx++];
        this.session.ingest(e);
        this.vt = evTs(e);
        if (e.k === 't') left--;
      }
      this.session.tick();
      this.version++;
      return;
    }
    if (what === 'event') {
      if (this.idx < this.events.length) {
        const e = this.events[this.idx++];
        this.session.ingest(e);
        this.vt = evTs(e);
      }
    } else if (what === 'trade') {
      while (this.idx < this.events.length) {
        const e = this.events[this.idx++];
        this.session.ingest(e);
        this.vt = evTs(e);
        if (e.k === 't') break;
      }
    } else {
      // a time step that starts in an empty period also skips it when gap skipping is on
      this.skipGap();
      this.advanceTo(this.vt + what);
    }
    this.session.tick();
    this.version++;
  }

  seek(t: number) {
    const wasPlaying = this.playing;
    this.pause();
    if (t < this.vt) {
      this.session.resetState();
      this.idx = 0;
      this.vt = this.t0;
    }
    this.advanceTo(t);
    if (wasPlaying) this.play();
  }

  dispose() {
    this.pause();
  }
}

export async function replayFromRecording(meta: RecSession): Promise<ReplayController> {
  const events = await loadEvents(meta.id);
  const inst = await getInstrument(meta.instrument);
  return new ReplayController(inst, events, { id: meta.id, label: `${meta.instrument} ${new Date(meta.start).toLocaleString()}`, hasBook: meta.hasBook });
}

/** historical trades for an arbitrary window (aggTrades: startTime/endTime then fromId pagination) */
export async function historicalTrades(id: string, start: number, end: number, maxTrades = 600_000, onProgress?: (n: number, ts: number) => void): Promise<(Trade & { id: number })[]> {
  if (!['BINANCE', 'BINANCEF'].includes(venueOf(id))) throw new Error('Historical trade windows are available for Binance instruments (other venues expose only recent trades via REST). Use ● record for live recordings on any venue.');
  const { v, symbol } = parseId(id);
  const base = v === 'spot' ? 'https://api.binance.com/api/v3' : 'https://fapi.binance.com/fapi/v1';
  const out: (Trade & { id: number })[] = [];
  const first = await getJSON<any[]>(`${base}/aggTrades?symbol=${symbol}&startTime=${start}&endTime=${Math.min(end, start + 3600_000 - 1)}&limit=1000`);
  let batch = first;
  while (batch.length && out.length < maxTrades) {
    for (const t of batch) {
      if (t.T > end) return out;
      out.push({ id: t.a, ts: t.T, price: +t.p, size: +t.q, side: t.m ? 'sell' : 'buy' });
    }
    onProgress?.(out.length, out[out.length - 1].ts);
    const next = batch[batch.length - 1].a + 1;
    batch = await getJSON<any[]>(`${base}/aggTrades?symbol=${symbol}&fromId=${next}&limit=1000`);
  }
  return out;
}

export async function replayFromHistory(id: string, start: number, end: number, onProgress?: (n: number, ts: number) => void): Promise<ReplayController> {
  const inst = await getInstrument(id);
  const trades = await historicalTrades(id, start, end, 600_000, onProgress);
  const events: RecEvent[] = trades.map((d) => ({ k: 't', d }));
  return new ReplayController(inst, events, { id: `hist:${id}:${start}`, label: `${inst.symbol} ${new Date(start).toLocaleString()} (trades only)`, hasBook: false });
}
