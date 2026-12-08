/**
 * Market feed abstraction. Every venue connector implements `MarketFeed` and
 * delivers normalised events (base-unit sizes, aggressor side, ms timestamps,
 * sequence-validated depth) to a MarketSession through FeedHandlers.
 */
import type { DepthDiff, DepthSnapshot, Instrument, Trade } from '../core/types';
import type { ReconnectingWS } from './ws';
import type { FlowEvent } from '../engines/orderflow';
import type { Tape } from '../engines/bookmapAddons';

export interface MboSnapshot {
  ts: number;
  /** pi → per-level order statistics */
  levels: Map<number, { side: 1 | -1; count: number; max: number; total: number }>;
  orders: number;
}

export interface FeedHandlers {
  onTrade: (t: Trade & { id?: number | string }) => void;
  onSnapshot: (s: DepthSnapshot) => void;
  onDiff: (d: DepthDiff) => void;
  onMark?: (m: { ts: number; mark: number; index: number; funding: number; nextFunding: number }) => void;
  onLiquidation?: (l: { ts: number; side: 'buy' | 'sell'; price: number; size: number }) => void;
  onMbo?: (m: MboSnapshot) => void;
  /** a fill against a KNOWN resting order (venue publishes maker order ids) */
  onMakerFill?: (e: Omit<FlowEvent, 'id'>) => void;
  /** Bookmap Trade Impact tape: all fills of one aggressive order (venues with taker/maker ids) */
  onTape?: (t: Tape) => void;
  /** best bid and ask pushed on every change (venues with a ticker stream) */
  onQuote?: (q: { ts: number; bid: number; ask: number }) => void;
  onStatus?: (s: string) => void;
}

export interface MarketFeed {
  readonly id: string;
  readonly keys: { trades: string; depth: string; [k: string]: string };
  readonly socket?: ReconnectingWS | null;
  start(): void;
  stop(): void;
  /**
   * Trades strictly before the first live trade, back to `sinceTs`, ascending.
   * Optional — venues without historical trade REST simply skip backfill.
   */
  backfill?(first: Trade & { id?: number | string }, sinceTs: number, onProgress?: (n: number, oldest: number) => void): Promise<(Trade & { id?: number | string })[]>;
  /** optional order-level (L3) snapshot polling */
  setMbo?(on: boolean, intervalMs?: number): void;
}

export type FeedFactory = (inst: Instrument, h: FeedHandlers) => MarketFeed;

const factories = new Map<string, FeedFactory>();

export function registerFeed(venue: string, f: FeedFactory) {
  factories.set(venue, f);
}

export function createFeed(inst: Instrument, h: FeedHandlers): MarketFeed {
  const venue = inst.id.split(':')[0];
  const f = factories.get(venue);
  if (!f) throw new Error(`no feed connector for venue ${venue}`);
  return f(inst, h);
}

/** Level update with an optional order count (OKX publishes it) */
export type LevelWithCount = [price: number, size: number, count?: number];
