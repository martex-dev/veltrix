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
| Multibook | Sum of Binance/Bybit/OKX perp books + merged trades | calculated | ms | from connect | AGG:<base> |
| News | CoinDesk, Cointelegraph, Decrypt, The Block, Bitcoin Magazine RSS (via local allow-listed proxy) | delayed | s | latest items | N |
| Economic calendar | Forex Factory weekly export (via local allow-listed proxy) | schedule | min | current week, no results | ECO, JRNL › Today |
| Exchange volumes | Binance, Bybit, OKX, Coinbase, Kraken REST tickers | delayed (polled) | — | 24 h | EMI |
| Calculated | Veltrix engines | calculated / estimated / reconstructed | — | — | badges on panels |
| Simulated | Paper engine | simulated | ms | local | PAPER, DOM click-trading |
