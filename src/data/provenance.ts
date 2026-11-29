/**
 * Data provenance registry. Every stream registers here with its source,
 * type, precision, coverage and known limitations; status/counters are
 * updated by connectors. The UI (status bar, DIAG panel, panel badges)
 * reads from it so users always know whether data is live, historical,
 * reconstructed, estimated, simulated or unavailable.
 */
import { shared } from '../core/shared';
import type { DataKind, Provenance, StreamStatus } from '../core/types';

class ProvenanceRegistry {
  private map = new Map<string, Provenance>();
  version = 0;

  register(p: Omit<Provenance, 'status' | 'messages' | 'gaps'> & { status?: StreamStatus }) {
    const prev = this.map.get(p.key);
    this.map.set(p.key, { messages: prev?.messages ?? 0, gaps: prev?.gaps ?? 0, status: p.status ?? prev?.status ?? 'idle', ...p });
    this.version++;
  }

  status(key: string, s: StreamStatus) {
    const p = this.map.get(key);
    if (p && p.status !== s) {
      p.status = s;
      this.version++;
    }
  }

  tick(key: string, ts = Date.now()) {
    const p = this.map.get(key);
    if (p) {
      p.messages = (p.messages ?? 0) + 1;
      p.lastUpdate = ts;
      if (p.status !== 'ok' && p.status !== 'resyncing') {
        p.status = 'ok';
        this.version++;
      }
    }
  }

  gap(key: string) {
    const p = this.map.get(key);
    if (p) {
      p.gaps = (p.gaps ?? 0) + 1;
      this.version++;
    }
  }

  setKind(key: string, kind: DataKind) {
    const p = this.map.get(key);
    if (p && p.kind !== kind) {
      p.kind = kind;
      this.version++;
    }
  }

  remove(key: string) {
    if (this.map.delete(key)) this.version++;
  }

  get(key: string) {
    return this.map.get(key);
  }

  all(): Provenance[] {
    return [...this.map.values()];
  }
}

export const provenance = shared('provenance', () => new ProvenanceRegistry()).value;

export const KIND_LABEL: Record<DataKind, string> = {
  live: 'LIVE',
  delayed: 'DELAYED',
  historical: 'HIST',
  reconstructed: 'RECON',
  calculated: 'CALC',
  estimated: 'EST',
  simulated: 'SIM',
  replay: 'REPLAY',
  unavailable: 'N/A',
};
