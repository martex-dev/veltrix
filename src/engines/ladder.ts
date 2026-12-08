/**
 * What a click on the DOM ladder does. Prices are tick indices; a ladder row covers the `group`
 * ticks starting at `row`.
 */
export interface LadderOrder {
  side: 'buy' | 'sell';
  type: 'limit' | 'stop';
  /** limit or stop price, tick index */
  pi: number;
}

/**
 * Buy column: a row below the best ask places a limit, at or above it a stop. Sell column: a row
 * reaching above the best bid places a limit, at or below it a stop. A limit never crosses the
 * spread, also when a compressed row contains it. `offset` moves limits further from the market.
 */
export function ladderOrder(side: 'buy' | 'sell', row: number, group: number, bestBid: number, bestAsk: number, offset = 0): LadderOrder | null {
  if (!Number.isFinite(bestBid) || !Number.isFinite(bestAsk)) return null;
  if (side === 'buy') return row < bestAsk ? { side, type: 'limit', pi: row - offset } : { side, type: 'stop', pi: row };
  return row + group - 1 > bestBid ? { side, type: 'limit', pi: Math.max(row, bestBid + 1) + offset } : { side, type: 'stop', pi: row };
}

/** orders whose price lies in a ladder row */
export function ordersInRow<T extends { price?: number; stopPx?: number }>(orders: T[], tick: number, row: number, group: number): T[] {
  return orders.filter((o) => {
    const px = o.price ?? o.stopPx;
    if (px === undefined) return false;
    const pi = Math.round(px / tick);
    return pi >= row && pi < row + group;
  });
}

/** resting size on the first levels of each side, and the bids' share of it */
export function bookBalance(bids: [number, number][], asks: [number, number][]): { bid: number; ask: number; share: number } {
  let bid = 0,
    ask = 0;
  for (const [, q] of bids) bid += q;
  for (const [, q] of asks) ask += q;
  return { bid, ask, share: bid + ask > 0 ? bid / (bid + ask) : 0.5 };
}

const COLUMN_RANK = ['price', 'bid', 'ask', 'orders', 'curBid', 'curAsk', 'psBid', 'psAsk', 'profile'];
/** the columns that fit into `width`, in their order: prices and book first, then recent trades, then the rest */
export function fitColumns(cols: string[], widthOf: (k: string) => number, width: number): string[] {
  const rank = (k: string) => (COLUMN_RANK.includes(k) ? COLUMN_RANK.indexOf(k) : 100);
  let left = width;
  const keep = new Set<number>();
  for (const i of cols.map((_, n) => n).sort((a, b) => rank(cols[a]) - rank(cols[b]) || a - b)) {
    left -= widthOf(cols[i]);
    if (left < 0 && rank(cols[i]) > 2) break;
    keep.add(i);
  }
  return cols.filter((_, n) => keep.has(n));
}
