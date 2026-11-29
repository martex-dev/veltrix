/**
 * Bookmap "Trading Statistics" for the simulated account (research/BOOKMAP_RESEARCH.md, session 12).
 *
 * Positions are flat-to-flat per symbol (PID): every fill that moves the position away from zero
 * belongs to the open position; a fill that crosses zero closes it and the remainder opens the next.
 * MAE / MFE use the traded price range while the position was open; post-trade MAE / MFE use the
 * range during `postMs` after the exit — both in price units relative to the average entry.
 */
import type { Fill } from './engine';

export interface PositionStat {
  pid: number;
  symbol: string;
  side: 1 | -1; // long / short
  entryT: number;
  exitT: number; // NaN while open
  avgEntry: number;
  avgExit: number;
  maxSize: number;
  fills: number;
  /** realized P&L − fees (closed part) */
  pnl: number;
  fees: number;
  /** most adverse / favourable move against the average entry while open (≥ 0, price units) */
  mae: number;
  mfe: number;
  /** after exit, over `postMs` */
  maePost: number;
  mfePost: number;
  ltpPost: number;
  open: boolean;
}

export interface GlobalStat {
  pnl: number;
  fees: number;
  trades: number;
  buys: number;
  sells: number;
  wins: number;
  losses: number;
  scratches: number;
  winPct: number;
  ordersCancelled: number;
  volume: number;
}

/** price range of a symbol over [t0, t1] (high, low, last) — provided by the caller from its trade store */
export type RangeFn = (symbol: string, t0: number, t1: number) => { hi: number; lo: number; last: number } | null;

export function positionStats(fills: Fill[], range: RangeFn, postMs = 60_000, now = Date.now()): PositionStat[] {
  const out: PositionStat[] = [];
  const open = new Map<string, { st: PositionStat; qty: number; cost: number; exitQty: number; exitVal: number }>();
  let pid = 0;
  const sorted = [...fills].sort((a, b) => a.ts - b.ts || a.id - b.id);
  const finish = (sym: string, x: NonNullable<ReturnType<typeof open.get>>, t: number) => {
    const st = x.st;
    st.exitT = t;
    st.open = false;
    st.avgExit = x.exitQty ? x.exitVal / x.exitQty : NaN;
    out.push(st);
    open.delete(sym);
  };
  for (const f of sorted) {
    let q = f.side === 'buy' ? f.qty : -f.qty;
    let x = open.get(f.symbol);
    let feeLeft = f.fee; // a flipping fill splits its fee between the closed and the new position
    // a fill can close the position and open the next one (flip)
    while (Math.abs(q) > 1e-12) {
      if (!x) {
        x = { st: { pid: ++pid, symbol: f.symbol, side: q > 0 ? 1 : -1, entryT: f.ts, exitT: NaN, avgEntry: f.price, avgExit: NaN, maxSize: 0, fills: 0, pnl: 0, fees: 0, mae: NaN, mfe: NaN, maePost: NaN, mfePost: NaN, ltpPost: NaN, open: true }, qty: 0, cost: 0, exitQty: 0, exitVal: 0 };
        open.set(f.symbol, x);
      }
      const st = x.st;
      st.fills++;
      const sameDir = Math.sign(q) === st.side;
      if (sameDir) {
        x.qty += q;
        x.cost += q * f.price;
        st.avgEntry = x.cost / x.qty;
        st.maxSize = Math.max(st.maxSize, Math.abs(x.qty));
        st.fees += feeLeft;
        st.pnl -= feeLeft;
        feeLeft = 0;
        q = 0;
      } else {
        const close = Math.min(Math.abs(q), Math.abs(x.qty));
        const share = (f.fee * close) / f.qty;
        st.pnl += close * (f.price - st.avgEntry) * st.side - share;
        st.fees += share;
        feeLeft -= share;
        x.exitQty += close;
        x.exitVal += close * f.price;
        x.qty -= close * st.side;
        x.cost = x.qty * st.avgEntry;
        q -= -st.side * close; // q has the opposite sign; remove the closing part
        if (Math.abs(x.qty) < 1e-12) {
          finish(f.symbol, x, f.ts);
          x = undefined;
        }
      }
    }
  }
  for (const x of open.values()) out.push(x.st);
  // excursions
  for (const st of out) {
    const end = st.open ? now : st.exitT;
    const r = range(st.symbol, st.entryT, end);
    if (r) {
      st.mfe = Math.max(0, st.side > 0 ? r.hi - st.avgEntry : st.avgEntry - r.lo);
      st.mae = Math.max(0, st.side > 0 ? st.avgEntry - r.lo : r.hi - st.avgEntry);
    }
    if (!st.open && postMs > 0 && st.exitT + postMs <= now) {
      const p = range(st.symbol, st.exitT, st.exitT + postMs);
      if (p) {
        st.mfePost = Math.max(0, st.side > 0 ? p.hi - st.avgEntry : st.avgEntry - p.lo);
        st.maePost = Math.max(0, st.side > 0 ? st.avgEntry - p.lo : p.hi - st.avgEntry);
        st.ltpPost = p.last;
      }
    }
  }
  return out.sort((a, b) => a.pid - b.pid);
}

export function globalStats(pos: PositionStat[], fills: Fill[], ordersCancelled: number): GlobalStat {
  const closed = pos.filter((p) => !p.open);
  const eps = 1e-9;
  const wins = closed.filter((p) => p.pnl > eps).length,
    losses = closed.filter((p) => p.pnl < -eps).length;
  return {
    pnl: closed.reduce((a, p) => a + p.pnl, 0),
    fees: pos.reduce((a, p) => a + p.fees, 0),
    trades: closed.length,
    buys: closed.filter((p) => p.side > 0).length,
    sells: closed.filter((p) => p.side < 0).length,
    wins,
    losses,
    scratches: closed.length - wins - losses,
    winPct: closed.length ? wins / closed.length : NaN,
    ordersCancelled,
    volume: fills.reduce((a, f) => a + f.qty, 0),
  };
}
