/** The workstation's single simulated account, wired to every live session. */
import { every } from '../core/clock';
import { PaperEngine } from './engine';
import { sessionHooks, sessions } from '../data/session';
import { provenance } from '../data/provenance';
import { shared } from '../core/shared';

const LS = 'veltrix.paper.v1';
// pop-out windows trade the main window's account (one account, one set of hooks, one saver)
const inst = shared('paper', () => new PaperEngine());
export const paper = inst.value;
if (inst.owned) initOwner();

function initOwner() {
  try {
    paper.load(JSON.parse(localStorage.getItem(LS) ?? 'null'));
  } catch {
    /* fresh account */
  }

  provenance.register({
    key: 'PAPER',
    source: 'Veltrix paper engine',
    exchange: 'SIMULATED',
    instrument: 'all',
    dataType: 'Simulated orders, fills, positions',
    kind: 'simulated',
    tsPrecision: 'ms',
    updateFrequency: 'on live trades',
    coverage: 'local account',
    limitations: ['fills are SIMULATED against live public data; no exchange connectivity', 'queue model cannot see cancellations ahead of you (MBP data)'],
    status: 'ok',
  });

  sessionHooks.trade.add((s, t) => paper.onTrade(s.id, t.ts, t.price, t.size, t.side, s.book));

  const lastNext = new Map<string, { next: number; rate: number }>();
  sessionHooks.mark.add((s, m) => {
    const prev = lastNext.get(s.id);
    // funding settles at nextFunding; when the exchange rolls nextFunding forward, the previous period settled
    if (prev && m.nextFunding > prev.next && m.ts >= prev.next) paper.applyFunding(s.id, prev.rate, m.mark, prev.next);
    lastNext.set(s.id, { next: m.nextFunding, rate: m.funding });
  });

  let lastSave = 0;
  every(() => {
    const marks: Record<string, number> = {};
    for (const s of sessions.all()) if (s.store.length) marks[s.id] = s.store.price[s.store.idx(s.store.length - 1)];
    paper.snapshot(Date.now());
    if (paper.version !== lastSave) {
      lastSave = paper.version;
      try {
        localStorage.setItem(LS, JSON.stringify(paper.toJSON()));
      } catch {
        /* ignore */
      }
    }
  }, 5000);
}

export function markOf(id: string): number {
  const s = sessions.get(id);
  return s && s.store.length ? s.store.price[s.store.idx(s.store.length - 1)] : NaN;
}
