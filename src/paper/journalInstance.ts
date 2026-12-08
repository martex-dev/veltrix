/** The one journal of this installation, kept in local storage and fed by the simulated account. */
import { every } from '../core/clock';
import { shared } from '../core/shared';
import { sessions } from '../data/session';
import { paper } from './instance';
import { Journal } from './journal';
import type { RangeFn } from './tradeStats';

const LS = 'veltrix.journal.v1';

/** price range from the session's trade store (only trades loaded in this app session are known) */
export const rangeFromSessions: RangeFn = (symbol, t0, t1) => {
  const s = sessions.get(symbol);
  // only answer when the loaded trades cover the whole interval — a partial range would understate MAE/MFE
  if (!s || !s.store.length || t0 < s.store.firstTs()) return null;
  let hi = -Infinity,
    lo = Infinity,
    last = NaN;
  for (let k = s.store.lowerBound(t0); k < s.store.length; k++) {
    const i = s.store.idx(k);
    if (s.store.ts[i] > t1) break;
    const p = s.store.price[i];
    if (p > hi) hi = p;
    if (p < lo) lo = p;
    last = p;
  }
  return isFinite(hi) ? { hi, lo, last } : null;
};

export const journalStatus = { error: '' };
const inst = shared(
  'journal',
  () =>
    new Journal((d) => {
      try {
        localStorage.setItem(LS, JSON.stringify(d));
        journalStatus.error = '';
      } catch {
        journalStatus.error = 'The journal could not be saved (browser storage is full). Export it, then delete old entries.';
      }
    }),
);
export const journal = inst.value;
if (inst.owned) {
  try {
    journal.load(JSON.parse(localStorage.getItem(LS) ?? 'null'));
  } catch {
    /* unreadable: start empty; the stored text is only overwritten by the first change */
  }
  let seen = '';
  const sync = () => {
    const v = `${paper.fills.length}:${paper.fills.at(-1)?.id}`;
    if (v === seen) return;
    seen = v;
    journal.addFills(paper.fills, 'sim', rangeFromSessions);
  };
  sync();
  every(sync, 5000);
}
