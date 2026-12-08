/**
 * Best bid / best ask history (one entry per change of either price), and where a trade printed
 * against the quote that stood before it.
 *
 * Binance pushes the best bid and ask of every change (bookTicker). Other venues: the top of the
 * order book after each depth update, so a quote can be as old as one update.
 */
export type At = 'above' | 'ask' | 'mid' | 'bid' | 'below' | 'unknown';
export const AT_LABEL: Record<At, string> = { above: 'Above ask', ask: 'At ask', mid: 'Between', bid: 'At bid', below: 'Below bid', unknown: '—' };

/** a quote older than this says nothing about a trade */
export const QUOTE_MAX_AGE = 10_000;

export class QuoteHistory {
  private ts: Float64Array;
  private b: Float64Array;
  private a: Float64Array;
  private head = 0;
  private n = 0;
  version = 0;
  /** last time any quote (changed or not) was seen: a standing quote does not go stale */
  seen = 0;
  /** where the quotes come from */
  source: 'ticker' | 'book' = 'book';

  constructor(readonly capacity = 200_000) {
    this.ts = new Float64Array(capacity);
    this.b = new Float64Array(capacity);
    this.a = new Float64Array(capacity);
  }

  get length() {
    return this.n;
  }
  private ix(k: number) {
    return (this.head - this.n + k + this.capacity * 2) % this.capacity;
  }
  tsAt(k: number) {
    return this.ts[this.ix(k)];
  }
  bidAt(k: number) {
    return this.b[this.ix(k)];
  }
  askAt(k: number) {
    return this.a[this.ix(k)];
  }

  clear() {
    this.head = this.n = 0;
    this.seen = 0;
    this.source = 'book';
    this.version++;
  }

  /** true when the quote differs from the last one */
  push(ts: number, bid: number, ask: number): boolean {
    if (!(bid > 0) || !(ask > 0)) return false;
    if (this.n) {
      const l = this.ix(this.n - 1);
      ts = Math.max(ts, this.ts[l]); // history stays in time order
      this.seen = Math.max(this.seen, ts);
      if (this.b[l] === bid && this.a[l] === ask) return false;
      if (this.ts[l] === ts) {
        // several changes in one millisecond: the last one stands
        this.b[l] = bid;
        this.a[l] = ask;
        this.version++;
        return true;
      }
    }
    this.seen = Math.max(this.seen, ts);
    this.ts[this.head] = ts;
    this.b[this.head] = bid;
    this.a[this.head] = ask;
    this.head = (this.head + 1) % this.capacity;
    if (this.n < this.capacity) this.n++;
    this.version++;
    return true;
  }

  /** first index whose time is ≥ t */
  lowerBound(t: number): number {
    let lo = 0,
      hi = this.n;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.ts[this.ix(m)] < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  /** the quote in force just BEFORE time t (the trade at t may itself have moved it) */
  before(t: number): { ts: number; bid: number; ask: number } | null {
    const k = this.lowerBound(t) - 1;
    if (k < 0) return null;
    // the newest quote counts as alive until it was last confirmed
    const alive = k === this.n - 1 ? Math.max(this.seen, this.tsAt(k)) : Infinity;
    if (t - alive > QUOTE_MAX_AGE) return null;
    return { ts: this.tsAt(k), bid: this.bidAt(k), ask: this.askAt(k) };
  }
}

/**
 * Where an aggressive order printed. `lo`/`hi` are the lowest and highest price it filled at: an
 * order that ate through the offer and filled above it counts as above the ask.
 */
export function printAt(q: { bid: number; ask: number } | null, side: 1 | -1, lo: number, hi: number, tick: number): At {
  if (!q || q.ask <= q.bid) return 'unknown';
  const e = tick / 2;
  if (hi > q.ask + e && (side > 0 || lo > q.ask + e)) return 'above';
  if (lo < q.bid - e && (side < 0 || hi < q.bid - e)) return 'below';
  if (side > 0) return hi >= q.ask - e ? 'ask' : lo <= q.bid + e ? 'bid' : 'mid';
  return lo <= q.bid + e ? 'bid' : hi >= q.ask - e ? 'ask' : 'mid';
}
