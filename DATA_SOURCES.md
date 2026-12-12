# Data Sources

Full research with verification details: [research/DATA_SOURCE_RESEARCH.md](research/DATA_SOURCE_RESEARCH.md). Live provenance of every stream: `DIAG` panel.

| Stream | Source | Kind | Precision | Coverage | Used by |
|---|---|---|---|---|---|
| Spot trades | Binance `aggTrade` WS (`stream.binance.com`) | live | ms | from connect + REST backfill | all order-flow panels |
| Spot L2 | Binance `depth@100ms` + REST snapshot (1000) | live | ms | from connect only | HM, DOM, OF, paper fills |
| Perp trades / mark / liquidations | Binance USD-M `/market` WS (`aggTrade`, `markPrice@1s`, `forceOrder`) | live | ms | from connect | order flow, DES, paper funding, LIQ |
| Perp L2 | Binance USD-M `/public` WS `depth@100ms` + REST snapshot | live | ms | from connect only | HM, DOM |
| Trade backfill / historical windows | Binance REST `aggTrades` (by id / time) | historical | ms | any past window | FP, VAP, QR, replay |
| OHLCV + taker-buy volume | Binance REST `klines` + WS `kline_*` | live/historical | ms | years | GP, QNT, BT, CORR, alerts |
| 24h tickers, funding snapshot | Binance REST `ticker/24hr`, `premiumIndex` | delayed (15 s) | ms | rolling 24 h | WEI, SCRN |
| Funding / OI / L-S / taker / basis history | Binance REST `fundingRate`, `futures/data/*` | historical | ms | funding: years; others: 30 d | DERIV, BT (funding) |
| Bybit / OKX perp snapshot | Bybit v5 `tickers`; OKX v5 public | live (polled) | ms | snapshot | DERIV › Cross-exchange |
| Options chain | Deribit `get_book_summary_by_currency` | live (polled 30 s) | ms | snapshot | OMON, OVDV, GEX, OSB |
| Options trades | Deribit WS `trades.option.<cur>.100ms` + REST last 1000 | live | ms | from load | OFLOW, GEX (flow) |
| IV index | Deribit `get_volatility_index_data` (DVOL) | historical | ms | 1 y | OVDV › DVOL |
| Bybit perp book / trades / mark / liquidations | Bybit v5 WS `orderbook.200`, `publicTrade`, `tickers`, `allLiquidation` | live | ms | from connect (+ last 1000 trades) | all order-flow panels, Multibook |
| OKX swap book (with order counts) / trades / mark / funding | OKX v5 WS `books`, `trades`, `mark-price`, `funding-rate` | live | ms | from connect (+ ~4k trades backfill) | order flow, DOM #Ord, Multibook |
| Coinbase spot L2 / trades | Coinbase WS `level2_batch` (top 50), `matches` | live | µs→ms | from connect (+ REST trades backfill) | order flow |
| Coinbase market-by-order | Coinbase REST `book?level=3` (polled, on demand) | live snapshots | ms | per poll | DOM #Ord / MaxOrd |
| Multibook | Sum of Binance/Bybit/OKX/Bitget perp books + merged trades | calculated | ms | from connect | AGG:<base> |
| Spot Multibook | Binance (USDT → USD at the Coinbase USDT-USD mid), Coinbase, Kraken, Bitstamp, Bitfinex books | calculated | ms | from connect | AGGS:<base> |
| Kraken spot L2 / trades | Kraken WS v2 `book` (500 levels, CRC32 checksum checked) + `trade`; REST `Trades` backfill | live | µs→ms | from connect (+ backfill) | order flow, AGGS, XVEN |
| Bitstamp spot L2 / trades | Bitstamp WS `order_book_` (top 100 snapshots, diffed locally) + `live_trades`; REST `transactions` (relay) | live | µs→ms | from connect (+ last hour) | order flow, AGGS, XVEN |
| Bitfinex spot L2 / trades | Bitfinex WS `book` P0 len 250 (with order counts) + `trades`; REST `trades/hist` (relay) | live | ms | from connect (+ backfill) | order flow, AGGS, XVEN |
| Upbit KRW spot L2 / trades | Upbit WS `orderbook` (15 levels) + `trade`; REST `trades/ticks` | live | ms | from connect (+ backfill) | order flow, XVEN (Korea premium) |
| Hyperliquid perp L2 / trades / funding | Hyperliquid WS `l2Book` fast (5 levels, ~0.5 s) merged with `l2Book` (20 levels, 10-15 s), `trades`, `activeAssetCtx` | live | ms | from connect, no backfill | order flow, XVEN |
| Bitget perp L2 / trades / mark | Bitget v2 WS `books` (sequence-checked), `trade`, `ticker`; REST `fills-history` | live | ms | from connect (+ backfill) | order flow, AGG, XVEN |
| Funding / OI / basis on nine venues | Binance, Bybit, OKX, Bitget, Gate, Hyperliquid, dYdX indexer, Deribit, Bitfinex `status/deriv` (relay) | live (polled) | ms | snapshot | DERIV › Cross-exchange, BTMM |
| Liquidations, all contracts | Binance `!forceOrder@arr`, OKX WS `liquidation-orders` (SWAP), Bitfinex WS `liq:global` | live | ms | from connect | DERIV › Liquidations |
| USDT-USD | Coinbase `USDT-USD` book mid | live (polled 15 s) | s | latest | AGGS, XVEN |
| Fiat rates | ECB reference rates via frankfurter.dev | daily fix | day | latest + history | XVEN (KRW), EMI (Upbit) |
| Coinbase / Korea premium history | Coinbase, Binance, Upbit hourly candles + ECB USD-KRW + Upbit KRW-USDT | historical | hour | ~10 days | XVEN › Premium history |
| Fear & Greed | alternative.me `fng` | daily | day | ~400 days | CTX |
| Crypto market cap, dominance | CoinGecko `/global` | delayed (5 min) | s | latest | CTX |
| Stablecoin supply | DefiLlama `stablecoins`, `stablecoincharts/all` | daily | day | ~400 days | CTX |
| Bitcoin network | mempool.space fees, mempool, `hashrate/3m`, `difficulty-adjustment` | delayed (1 min) | s | 3 months | CTX |
| Macro markets | Yahoo Finance chart endpoint (unofficial, relay): S&P 500, Nasdaq 100, DXY, gold, 10-year, VIX, IBIT | delayed (15 min) | day | 6 months | CTX |
| US Treasury curve | treasury.gov daily par yield curve CSV (relay) | daily | day | this and last year | CTX |
| News | CoinDesk, Cointelegraph, Decrypt, The Block, Bitcoin Magazine RSS (via local allow-listed proxy) | delayed | s | latest items | N |
| Economic calendar | Forex Factory weekly export (via local allow-listed proxy) | schedule | min | current week, no results | ECO, JRNL › Today |
| Exchange volumes | Binance, Bybit, OKX, Coinbase, Kraken, Deribit, Bitget, Gate, Hyperliquid, Bitstamp, Bitfinex, Upbit REST tickers | delayed (polled) | — | 24 h | EMI |
| Calculated | Veltrix engines | calculated / estimated / reconstructed | — | — | badges on panels |
| Simulated | Paper engine | simulated | ms | local | PAPER, DOM click-trading |

## Local data relay (session 24)
A browser page may only read another site's answer if that site allows it (CORS). Bitfinex REST, Bitstamp's trade history and pair list, Yahoo's chart endpoint, the US Treasury CSV, OKX statistics and blockchain.info do not. Veltrix fetches those through a relay that runs inside the desktop app (and the dev server): `/proxy/data/<id>/<path>`, with the hosts listed in `config/data-proxy.json`. It only answers GET, rejects `..`, `//` and characters outside a short list, and checks that the final URL stays on the listed host. WebSockets do not need it. Without the desktop app (plain browser preview) these sources show as unavailable.

Probed and not used: BitMEX (403 from here), Stooq (403), Farside ETF flows (Cloudflare challenge), KuCoin and MEXC (need a token or no CORS; the six venues added cover the same ground).
