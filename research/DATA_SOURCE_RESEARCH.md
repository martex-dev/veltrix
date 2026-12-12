# Data Source Research

Verified 2026-11-28 by direct HTTP requests from the dev machine with `Origin: http://localhost:5173` (all returned 200 with a permissive `Access-Control-Allow-Origin`). This means Veltrix can consume every source below **directly from the browser/Electron renderer** with no backend.

| Exchange | REST base | WS | CORS | Notes |
|---|---|---|---|---|
| Binance spot | api.binance.com, data-api.binance.vision | wss://stream.binance.com:9443/stream | `*` | depth snapshot ≤5000 levels; `@depth@100ms` diff stream; `@aggTrade` (fills of one taker at one price aggregated); klines; 24h tickers |
| Binance USD-M futures | fapi.binance.com | wss://fstream.binance.com/stream | `*` | premiumIndex (mark/index/funding), fundingRate history, openInterest, `futures/data/openInterestHist`, `globalLongShortAccountRatio`, `topLongShortPositionRatio`, `takerlongshortRatio`, `@forceOrder` liquidations (only largest per 1000ms per symbol is pushed → **sampled**, documented limitation), `@markPrice@1s` |
| Bybit v5 | api.bybit.com | wss://stream.bybit.com/v5/public/linear | reflected | tickers (funding, OI, mark, index), orderbook.50/200/500 deltas, publicTrade, allLiquidation |
| OKX v5 | www.okx.com | wss://ws.okx.com:8443/ws/v5/public | reflected | books (with **order count per level**), trades, funding-rate, open-interest, liquidation-orders |
| Deribit | www.deribit.com/api/v2 | wss://www.deribit.com/ws/api/v2 | reflected | **options**: get_book_summary_by_currency (bid/ask/mark, mark_iv, OI, volume, underlying per expiry), get_instruments, get_last_trades_by_currency (iv, direction, block_trade_id, index price) → options flow; ticker (greeks); DVOL volatility index; free & unauthenticated |
| Coinbase Exchange | api.exchange.coinbase.com | wss://ws-feed.exchange.coinbase.com | `*` | `level2` channel now requires auth; `full` channel = **L3/MBO** (public, heavy); matches |
| Kraken | api.kraken.com | wss://ws.kraken.com/v2 | reflected | book (L2, checksummed), trade, **level3 requires auth** |

## Data categories & availability
| Category | Free? | Source used | Historical? |
|---|---|---|---|
| Trades (tick) | ✅ | Binance aggTrade WS; REST aggTrades (historical by id/time) | ✅ REST backfill (Binance aggTrades ~ unlimited by time window of 1h per request) |
| OHLCV | ✅ | Binance klines | ✅ years |
| L2 order book live | ✅ | Binance diff depth (snapshot + diffs, `U/u` sequencing) | ❌ **no free historical L2** — Veltrix records its own |
| L3 / MBO | ◐ | Coinbase `full` (not yet implemented) | ❌ |
| Funding | ✅ | Binance premiumIndex/fundingRate, Bybit, OKX | ✅ |
| Open interest | ✅ | Binance openInterest + openInterestHist (30d) | ◐ 30 days |
| Liquidations | ◐ | Binance forceOrder (sampled 1/s/symbol) | ❌ |
| Long/short ratios | ✅ | Binance futures/data | ◐ 30 days |
| Options chain | ✅ | Deribit | ❌ snapshot only |
| Options trades | ✅ | Deribit last_trades_by_currency | ◐ recent |
| IV index | ✅ | Deribit DVOL (get_volatility_index_data) | ✅ |
| News | ◐ | Public RSS (CoinDesk, Cointelegraph, Decrypt…) — **no CORS → requires Veltrix dev/Electron proxy** | headlines only |
| Macro calendar | ❌ | No free CORS-enabled source found | — |

## Key protocol details (implemented)
- **Binance order book sync**: open diff stream, buffer events; GET `/depth?limit=1000`; drop events with `u <= lastUpdateId`; first applied event must satisfy `U <= lastUpdateId+1 <= u`; afterwards each event's `U` must equal previous `u+1` (spot) → otherwise **gap → resync**. Futures uses `pu` == previous `u`.
- **Aggressor side**: Binance `m` (buyer is maker) = true ⇒ seller was aggressor (sell market order). This is *exchange-reported*, not inferred (no tick-rule needed). Deribit `direction` likewise exchange-reported.
- Timestamps: Binance ms (event time `E`, trade time `T`); Deribit ms + µs (`usIn`). Precision recorded per stream in provenance.

## Session 24 probe (2026-12-12): what a desktop page can read for free
Each endpoint was requested from the app's origin; "CORS" means the browser may read the answer directly, "relay" that it needs the local data relay, "blocked" that it refused automated requests from here.

| Source | Endpoint(s) | Result | Notes |
|---|---|---|---|
| Kraken | WS v2 `wss://ws.kraken.com/v2` book/trade; REST `AssetPairs`, `Trades` | CORS | book depth 10-1000; CRC32 checksum over the top 10 levels |
| Bitstamp | WS `wss://ws.bitstamp.net` `order_book_`, `live_trades`; REST `order_book`, `ticker` | CORS | `transactions`, `trading-pairs-info`: relay |
| Bitfinex | WS `wss://api-pub.bitfinex.com/ws/2` book/trades/`liq:global`/`status` | WS fine | all REST (`conf`, `tickers`, `trades/hist`, `status/deriv`): relay |
| Upbit | WS `wss://api.upbit.com/websocket/v1`; REST `market/all`, `ticker`, `trades/ticks`, `candles` | CORS | books are 15 levels, sent whole |
| Hyperliquid | WS `wss://api.hyperliquid.xyz/ws`; POST `/info` | CORS | `l2Book` 20 levels every 10-15 s; with `fast: true` 5 levels every ~0.5 s; no trade history |
| Bitget | WS `wss://ws.bitget.com/v2/ws/public` books/trade/ticker; REST v2 mix | CORS | `seq`/`pseq` on every book push |
| Gate | REST `futures/usdt/tickers`, `contract_stats` | CORS | used for funding and OI |
| dYdX v4 | indexer `perpetualMarkets` | CORS | oracle price, no index → basis not shown |
| Deribit | `get_book_summary_by_currency` (future) | CORS | BTC and ETH inverse perpetuals |
| OKX | WS `liquidation-orders`; REST public | CORS | `rubik/stat`: relay |
| Coinbase | REST `products/USDT-USD/book`, `candles` | CORS | USDT-USD mid; hourly candles for the premium |
| frankfurter.dev (ECB) | `/v1/latest`, `/v1/{from}..{to}` | CORS | `api.frankfurter.app` answers 301 without CORS: use `.dev` |
| open.er-api.com | `/v6/latest/USD` | CORS | kept as an alternative, not used |
| alternative.me | `/fng/?limit=` | CORS | |
| CoinGecko | `/api/v3/global` | CORS | rate-limited; polled every 5 min at most |
| DefiLlama | `stablecoins.llama.fi/stablecoins`, `stablecoincharts/all` | CORS | |
| mempool.space | fees, mempool, `mining/hashrate/3m`, `difficulty-adjustment` | CORS | |
| Yahoo Finance | `query1.finance.yahoo.com/v8/finance/chart/<sym>` | relay | unofficial; daily closes for indices, futures, ETFs |
| US Treasury | daily par yield curve CSV per year | relay | |
| blockchain.info | `api.blockchain.info/charts/*` | relay | listed in the relay, not used yet |
| BitMEX | REST and WS | blocked (403) | |
| Stooq | CSV quotes | blocked (403) | |
| Farside | ETF flow tables | blocked (Cloudflare) | |
| KuCoin, MEXC | REST | no CORS / WS token needed | not added: the six venues above cover the same ground |
