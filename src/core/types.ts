/**
 * Core normalized market-data types shared by every Veltrix module.
 *
 * Prices are carried as floats at the edges (connectors / UI) but every
 * aggregation engine works in integer *price indices* (pi = round(price / tick))
 * so that level keys are exact and float drift can never split a level.
 */

/** Aggressor side of a trade. 'buy' = market buy lifted the ask. */
export type Side = 'buy' | 'sell';

export interface Trade {
  /** exchange trade timestamp, ms since epoch */
  ts: number;
  price: number;
  /** base-asset quantity */
  size: number;
  /** aggressor side — exchange reported where available */
  side: Side;
  id?: number | string;
  /** source venue (set for aggregated / multi-venue sessions) */
  venue?: string;
}

/** price, size (base units) and optional number of orders at the level; size 0 = level removed */
export type LevelUpdate = [price: number, size: number, count?: number];

export interface DepthSnapshot {
  ts: number;
  bids: LevelUpdate[];
  asks: LevelUpdate[];
  /** exchange sequence id */
  seq?: number;
}

export interface DepthDiff {
  ts: number;
  bids: LevelUpdate[];
  asks: LevelUpdate[];
  firstSeq?: number;
  lastSeq?: number;
  prevSeq?: number;
}

export type MarketType = 'spot' | 'perp' | 'future' | 'option' | 'index';

export interface Instrument {
  /** canonical id, e.g. "BINANCE:BTCUSDT" or "BINANCEF:BTCUSDT" */
  id: string;
  exchange: string;
  symbol: string;
  base: string;
  quote: string;
  type: MarketType;
  tickSize: number;
  lotSize: number;
  /** contract multiplier (1 for spot/linear) */
  multiplier: number;
  /** perpetual funding interval in hours */
  fundingIntervalH?: number;
}

/** Data provenance — every stream in Veltrix carries one of these. */
export type DataKind =
  | 'live'
  | 'delayed'
  | 'historical'
  | 'reconstructed'
  | 'calculated'
  | 'estimated'
  | 'simulated'
  | 'replay'
  | 'unavailable';

export type StreamStatus = 'idle' | 'connecting' | 'ok' | 'degraded' | 'resyncing' | 'down';

export interface Provenance {
  key: string;
  source: string;
  exchange: string;
  instrument: string;
  dataType: string;
  kind: DataKind;
  tsPrecision: 'ns' | 'us' | 'ms' | 's' | 'min' | 'day';
  updateFrequency: string;
  coverage: string;
  limitations: string[];
  status: StreamStatus;
  lastUpdate?: number;
  messages?: number;
  gaps?: number;
}

export interface Candle {
  t: number; // open time ms
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** taker-buy volume when the source reports it (Binance klines do) */
  vb?: number;
  trades?: number;
  /** close time */
  tc?: number;
}
