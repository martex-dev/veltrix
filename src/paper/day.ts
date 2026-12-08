/** Journal day overview (Journalytix "Day Overview" — functional equivalent): what today made, what is open, what the stops risk. */
import { isLive, type PaperOrder, type Position } from './engine';

export interface StopRisk {
  /** result of the open position if every protecting stop fills at its price (fees and slippage not counted) */
  atStop: number;
  /** quantity a stop protects, and the quantity nothing protects */
  covered: number;
  naked: number;
}
/** stops protecting a position, nearest first, up to the position's size */
export function stopRisk(p: Pick<Position, 'symbol' | 'qty' | 'avgPx'>, orders: PaperOrder[]): StopRisk {
  const dir = Math.sign(p.qty);
  const stops = orders
    .filter((o) => isLive(o) && o.symbol === p.symbol && (o.side === 'sell' ? 1 : -1) === dir && (o.type === 'stop' || o.type === 'stop-limit') && o.stopPx !== undefined)
    .sort((a, b) => (b.stopPx! - a.stopPx!) * dir);
  let left = Math.abs(p.qty),
    atStop = 0;
  for (const o of stops) {
    const q = Math.min(left, o.qty - o.filled);
    if (q <= 0) continue;
    atStop += q * dir * (o.stopPx! - p.avgPx);
    left -= q;
  }
  const covered = Math.abs(p.qty) - left;
  return { atStop, covered, naked: left > 1e-12 ? left : 0 };
}

export interface DayOverview {
  start: number;
  /** change of the account's value since the day began (UTC) */
  day: number;
  /** result of the day's fills, after fees */
  closed: number;
  fees: number;
  trades: number;
  open: number;
  /** loss left before the daily loss limit; Infinity without one */
  room: number;
  /** highest point of the day's result and the fall since */
  peak: number;
  givenBack: number;
  curve: { ts: number; v: number }[];
}
export function dayOverview(
  acct: { equity: number; dayStartEquity: number; maxDailyLoss: number; curve: { ts: number; eq: number }[]; fills: { ts: number; realized: number; fee: number }[]; open: number },
  now: number,
): DayOverview {
  const start = Math.floor(now / 86_400_000) * 86_400_000;
  const f = acct.fills.filter((x) => x.ts >= start);
  const fees = f.reduce((a, x) => a + x.fee, 0);
  const day = acct.equity - acct.dayStartEquity;
  const curve = [...acct.curve.filter((x) => x.ts >= start).map((x) => ({ ts: x.ts, v: x.eq - acct.dayStartEquity })), { ts: now, v: day }];
  const peak = curve.reduce((m, x) => Math.max(m, x.v), 0);
  return { start, day, closed: f.reduce((a, x) => a + x.realized, 0) - fees, fees, trades: f.length, open: acct.open, room: acct.maxDailyLoss > 0 ? Math.max(0, acct.maxDailyLoss + day) : Infinity, peak, givenBack: peak - day, curve };
}
