/**
 * Bookmap Tradermap Pro-style views on market-by-order data (Coinbase level-3 snapshots).
 * Filters first (order age, size range), then a transformation per price:
 * order count, total size, average order size; plus the distribution of orders by size and the
 * "cancelled book" (orders that vanished unfilled between snapshots, kept for a window).
 */

export interface MboOrder {
  side: 1 | -1;
  price: number;
  size: number;
  /** executed by public matches since the snapshot */
  exec: number;
  /** first time this order was seen in a snapshot */
  seen: number;
}

export interface LensRow {
  /** row price (bucket bottom) */
  price: number;
  side: 1 | -1;
  orders: number;
  size: number;
  avg: number;
  /** size cancelled at this row within the cancelled-book window */
  cancelled: number;
}

export interface LensOptions {
  tick: number;
  /** ticks per row */
  group: number;
  lo: number;
  hi: number;
  /** keep orders with remaining size in [minSize, maxSize] (0 = no bound) */
  minSize?: number;
  maxSize?: number;
  /** keep orders that have rested at least this long (Tradermap "order duration") */
  minAgeMs?: number;
  now: number;
  cancels?: { ts: number; side: 1 | -1; price: number; size: number }[];
  /** cancelled orders stay this long */
  cancelWindowMs?: number;
}

export function mboLens(orders: Iterable<MboOrder>, o: LensOptions): LensRow[] {
  const bucket = (p: number) => Math.floor(Math.round(p / o.tick) / o.group) * o.group * o.tick;
  const key = (side: number, p: number) => `${side}|${bucket(p).toFixed(10)}`;
  const rows = new Map<string, LensRow>();
  const get = (side: 1 | -1, p: number) => {
    const k = key(side, p);
    let r = rows.get(k);
    if (!r) rows.set(k, (r = { price: +bucket(p).toFixed(10), side, orders: 0, size: 0, avg: 0, cancelled: 0 }));
    return r;
  };
  for (const x of orders) {
    if (x.price < o.lo || x.price > o.hi) continue;
    const rem = x.size - x.exec;
    if (rem <= 1e-12) continue;
    if (o.minSize && rem < o.minSize) continue;
    if (o.maxSize && rem > o.maxSize) continue;
    if (o.minAgeMs && o.now - x.seen < o.minAgeMs) continue;
    const r = get(x.side, x.price);
    r.orders++;
    r.size += rem;
  }
  if (o.cancels)
    for (const c of o.cancels) {
      if (o.now - c.ts > (o.cancelWindowMs ?? 60_000) || c.price < o.lo || c.price > o.hi) continue;
      get(c.side, c.price).cancelled += c.size;
    }
  for (const r of rows.values()) r.avg = r.orders ? r.size / r.orders : 0;
  return [...rows.values()].sort((a, b) => b.price - a.price || a.side - b.side);
}

/** Tradermap "distribution of orders by size": order counts in logarithmic size bins, bids and asks separately */
export function sizeDistribution(orders: Iterable<MboOrder>, binsPerDecade = 3): { lo: number; hi: number; bids: number; asks: number }[] {
  const counts = new Map<number, { bids: number; asks: number }>();
  for (const x of orders) {
    const rem = x.size - x.exec;
    if (rem <= 1e-12) continue;
    const b = Math.floor(Math.log10(rem) * binsPerDecade);
    const c = counts.get(b) ?? { bids: 0, asks: 0 };
    if (x.side > 0) c.bids++;
    else c.asks++;
    counts.set(b, c);
  }
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([b, c]) => ({ lo: Math.pow(10, b / binsPerDecade), hi: Math.pow(10, (b + 1) / binsPerDecade), ...c }));
}
