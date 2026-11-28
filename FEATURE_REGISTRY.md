# Feature Registry

_Generated 2026-11-28 from `src/registry/features.ts` — do not edit by hand; run `npm run registry`._

Status semantics: **Verified** = exercised in the running app against live exchange data and covered by tests where applicable · **Tested** = engine covered by automated tests and wired into the UI · **Implemented** = works in the UI without a dedicated automated test · **Planned/Researched** = not built · **Blocked** = requires data that is not freely available.

| Status | Count |
|---|---|
| Verified | 45 |
| Tested | 41 |
| Implemented | 41 |
| Planned | 9 |
| Researched | 2 |
| Blocked by external limitation | 3 |
| **Total** | **141** |

## Heatmap

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F001 | Liquidity heatmap (order-book history) | Verified | HM panel · engines/heatmap.ts | L2 depth (live) | XL | engines.test.ts › Heatmap | History only from connect / recordings — no free historical L2 exists; region before is shown hatched "not recorded". |
| F002 | Upper/lower cut-off (percentile, adaptive) | Implemented | HM › cut | calculated | M |  |  |
| F003 | Contrast / gamma control | Implemented | HM › γ | calculated | S |  |  |
| F004 | Colour maps (Veltrix, thermal, ocean, greyscale) | Implemented | HM › palette | calculated | S |  |  |
| F005 | Volume dots / bubbles with clustering | Verified | HM › trades | trades | M |  |  |
| F006 | Volume bars strip (buy/sell) | Implemented | HM bottom strip | trades | S |  |  |
| F007 | BBO lines | Implemented | HM | L2 | S |  |  |
| F008 | Current order book (COB) column | Implemented | HM › COB | L2 | S |  |  |
| F009 | Time & price zoom, pan, auto-recentre, follow | Implemented | HM | — | M |  |  |
| F010 | Crosshair data tooltip (resting size at cursor) | Implemented | HM | L2 | S |  |  |
| F011 | Aggregated / cumulative depth view | Planned | — | L2 | S |  |  |
| F012 | Multibook (cross-exchange aggregated book) | Verified | AGG:<base> · MB · WS:MULTIBOOK · data/aggregate.ts | L2 multi-venue | L |  |  |
| F013 | Large Lot Tracker (largest single order) | Verified | DOM › MaxOrd (Coinbase MBO snapshot) | MBO | M |  | Coinbase only, via polled REST level-3 snapshots (every 20 s); Binance/Bybit/OKX publish MBP only. |

## Footprint

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F014 | Bid × Ask footprint | Verified | FP › Bid×Ask | trades | L | footprint.test.ts |  |
| F015 | Delta, volume, split-profile and profile display modes | Implemented | FP › mode | trades | M |  |  |
| F016 | Bar types: time, tick, volume, range, renko, delta, reversal | Tested | FP › bar type · engines/footprint.ts | trades | L | footprint.test.ts | Renko is trade-anchored (brick opens at first trade after completion). |
| F017 | Price grouping (ticks per row, auto) | Tested | FP › rows×tick | trades | S |  |  |
| F018 | Diagonal & horizontal imbalances (ratio, min volume, zeros-as-ones) | Tested | FP › imb/diag/min | calculated | M | footprint.test.ts |  |
| F019 | Stacked imbalance zones | Tested | FP › stack | calculated | S |  |  |
| F020 | Unfinished auctions | Tested | FP "UA" | calculated | S |  |  |
| F021 | POC per bar & value area | Tested | FP | calculated | S |  |  |
| F022 | Naked POC lines | Tested | FP › nPOC | calculated | S |  |  |
| F023 | Absorption / exhaustion / delta-divergence signals | Tested | FP › signals | estimated | M |  | Heuristics, not observations. |
| F024 | Per-bar statistics (volume, delta, delta%, CVD, max/min Δ, trades, duration) | Tested | FP › stats | calculated | M |  |  |
| F025 | Trade-size filter | Tested | FP › size≥ | trades | S |  |  |
| F026 | Historical footprint from backfilled trades | Verified | session backfill | historical trades | M |  |  |
| F027 | Pullback columns / historical pullback delta | Planned | — | trades | M |  |  |
| F028 | All 21 Sierra colouring methods | Researched | research/SIERRA_CHART_RESEARCH.md | calculated | M |  |  |

## DOM

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F029 | Price ladder with bid/ask depth & depth bars | Verified | DOM | L2 | L |  |  |
| F030 | Pulling / stacking (rolling window, net of executions) | Verified | DOM › P/S | L2 + trades | M | engines.test.ts › DomEngine | Trade/depth stream ordering is not guaranteed → compensation approximate within 100 ms. |
| F031 | Current traded at bid/ask (since price arrived) | Tested | DOM › CurB/CurA | trades | S |  |  |
| F032 | Recent traded volume (timeout) | Tested | DOM › RecB/RecA | trades | S |  |  |
| F033 | Session volume at price & delta column, VP column | Implemented | DOM | trades | S |  |  |
| F034 | Configurable columns & ladder compression | Implemented | DOM › columns / ×tick | — | M |  |  |
| F035 | Click-to-trade (limit/stop by side), cancel at price | Implemented | DOM | simulated | M |  |  |
| F036 | Depth totals, spread, OBI, net pull/stack footer | Implemented | DOM footer | calculated | S |  |  |
| F037 | Number of orders per level | Verified | DOM › #Ord (OKX live; Coinbase MBO snapshot) | order counts | S |  |  |
| F038 | Queue position estimate for working orders | Tested | PAPER › Orders › queue ahead | simulated | M |  |  |

## Tape

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F039 | Time & sales with filters (size range, side) | Verified | QR | trades | S |  |  |
| F040 | Reconstructed tape (merge fills of one taker order) | Verified | QR › reconstruct | reconstructed | M | engines.test.ts › TapeEngine |  |
| F041 | Block / large trade highlight (auto percentile) | Implemented | QR › block | trades | S |  |  |
| F042 | Pace of tape & market balance | Verified | QR header · OF panel | calculated | M |  |  |
| F043 | Summary tape (one row per inside move) | Planned | — | trades + L1 | S |  |  |
| F140 | Venue-tagged multi-venue tape | Verified | QR on AGG: | trades | S |  |  |

## Order-flow analytics

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F044 | CVD (cumulative volume delta) | Verified | OF · GP study · FP stats | trades / klines | M |  |  |
| F045 | Order-book imbalance (distance-weighted) | Verified | OF · DOM | L2 | S |  |  |
| F046 | Near / far liquidity sentiment | Implemented | OF | L2 | S |  |  |
| F047 | Volatility regime meter | Implemented | OF | trades | S |  |  |
| F048 | Large trade & sweep detection | Verified | OF events · HM markers · ALRT | trades | M |  |  |
| F049 | Iceberg candidates (MBP heuristic) | Tested | OF events · HM ◇ | estimated | M |  | Heuristic; true iceberg detection needs MBO. |
| F050 | Liquidity pulled / added events | Implemented | OF events · HM ✕ | L2 + trades | M |  |  |
| F051 | Stop-run detection | Planned | — | trades | M |  |  |
| F139 | Venue liquidity share (Multibook) | Implemented | OF dashboard on AGG: | L2 multi-venue | S |  |  |

## Profiles

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F052 | Volume profile with POC / VAH / VAL | Tested | VAP | trades | M | engines.test.ts |  |
| F053 | Delta profile | Implemented | VAP › Delta | trades | S |  |  |
| F054 | HVN / LVN (peaks & valleys) | Implemented | VAP | calculated | S |  |  |
| F055 | TPO market profile (letters, IB, single prints, VA by time) | Tested | VAP › TPO | trades | M |  |  |
| F056 | Session VWAP with σ bands; daily VWAP study | Tested | OF · GP VWAP | calculated | S |  |  |
| F057 | Anchored VWAP / anchored profile (click to anchor) | Planned | — | calculated | S |  |  |
| F058 | Composite / split / merge profiles | Planned | — | calculated | M |  |  |

## Charts

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F059 | Candles / OHLC / line / area / Heikin-Ashi / close-Renko | Verified | GP | klines | M |  |  |
| F060 | 35 built-in studies (MAs, oscillators, volatility, trend, volume, order flow) | Tested | GP › + study · engines/indicators.ts | calculated | L | indicators.test.ts |  |
| F061 | Custom studies via VFL formula language | Tested | GP › + study › custom · STUDY | calculated | L | indicators.test.ts › formula language |  |
| F062 | Drawing tools: horizontal, trend, rectangle, Fibonacci | Implemented | GP toolbar | — | M |  |  |
| F063 | Log scale, auto/manual price scale, follow | Implemented | GP | — | S |  |  |
| F064 | Linked crosshair & symbol across panels | Implemented | link groups | — | M |  |  |
| F065 | Point & figure, Kagi, three-line break | Planned | — | klines | M |  |  |
| F066 | Elliott-wave auto analysis / harmonic scanner | Researched | research/MOTIVEWAVE_RESEARCH.md | calculated | XL |  |  |

## Options

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F067 | Options chain (OMON) | Verified | OMON | Deribit REST | M |  |  |
| F068 | Greeks: delta, gamma, vega, theta, rho, vanna, charm | Tested | options/blackscholes.ts | calculated | M | options.test.ts |  |
| F069 | Implied volatility solver | Tested | impliedVol() | calculated | S |  |  |
| F070 | Volatility smile, term structure, 25Δ RR/BF, surface | Verified | OVDV | calculated | M |  |  |
| F071 | IV rank / percentile (DVOL) | Implemented | OVDV › DVOL | Deribit DVOL | S |  |  |
| F072 | Expected move | Tested | termStructure() | calculated | S |  |  |
| F073 | Max pain (descriptive) | Tested | OMON header · GEX › OI | calculated | S |  |  |
| F074 | Put/call OI & volume ratios | Tested | OMON header | calculated | S |  |  |
| F075 | GEX / DEX / vanna / charm exposure by strike + gamma flip | Verified | GEX | estimated | L |  | Dealer positions are not published — estimates only. |
| F076 | Options flow (live trades, premium, size/OI, block, unusual score) | Verified | OFLOW | Deribit WS | M |  | Opening/closing unknown. |
| F077 | Strategy builder & payoff/scenario analysis | Tested | OSB | calculated | M |  |  |
| F078 | Historical options chains / historical flow | Blocked by external limitation | — | paid | M |  |  |

## Derivatives

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F079 | Funding rate history & cumulative funding | Verified | DERIV | Binance REST | S |  |  |
| F080 | Open interest history | Verified | DERIV | Binance REST | S |  |  |
| F081 | Long/short ratios (accounts, top traders), taker ratio | Verified | DERIV | Binance REST | S |  |  |
| F082 | Perp basis | Verified | DERIV | Binance REST | S |  |  |
| F083 | Liquidations (per symbol & market-wide) | Implemented | DERIV › Liquidations | Binance WS | S |  | Exchange samples 1/s/symbol — lower bound. |
| F084 | Cross-exchange funding / OI / basis (Binance, Bybit, OKX) | Implemented | DERIV › Cross-exchange · FUND | multi REST | M |  |  |
| F085 | Mark/index/funding live | Verified | DES · session | Binance WS | S |  |  |

## Quant

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F086 | Return distribution, moments, histogram vs normal | Tested | QNT | klines | M | quant.test.ts |  |
| F087 | VaR / CVaR (historical & parametric) | Tested | QNT | calculated | S |  |  |
| F088 | Hurst exponent, autocorrelation (returns & \|returns\|) | Tested | QNT | calculated | S |  |  |
| F089 | Realised vol estimators (close-close, Parkinson, Garman-Klass) | Tested | QNT | calculated | S |  |  |
| F090 | Correlation matrix, betas, rolling correlation, COMP | Tested | CORR | calculated | M |  |  |
| F091 | Data export (CSV) | Implemented | QNT › CSV | — | S |  |  |

## Backtesting

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F092 | Event-driven backtester (no look-ahead, next-open fills) | Verified | BT · quant/backtest.ts | klines | XL | quant.test.ts › backtester |  |
| F093 | Fees, slippage, historical funding, leverage | Tested | BT | calculated | M |  |  |
| F094 | Stops/targets intrabar (stop-first conservative) | Tested | BT | calculated | S |  |  |
| F095 | Position sizing: fixed fraction, volatility target | Tested | BT | calculated | S |  |  |
| F096 | Daily loss limit (risk limit) | Tested | BT | calculated | S |  |  |
| F097 | Exhaustive grid optimiser with heat map | Verified | BT › Optimise | calculated | M |  |  |
| F098 | Genetic optimiser (seeded) | Tested | BT › Genetic | calculated | M |  |  |
| F099 | Walk-forward analysis (rolling/anchored, OOS stitching, efficiency) | Verified | BT › Walk-fwd | calculated | M |  |  |
| F100 | Monte Carlo trade bootstrap | Verified | BT › Monte Carlo | calculated | S |  |  |
| F101 | Benchmark comparison, full metric set, assumption disclosure | Verified | BT | calculated | M |  |  |
| F102 | Strategy templates (5) + formula strategies | Verified | BT | calculated | M |  |  |
| F103 | Saved runs / strategy versioning & comparison | Implemented | BT › Runs | — | S |  |  |
| F104 | Tick-level / order-book backtesting on recordings | Verified | TBT · quant/tickBacktest.ts | recordings | XL |  |  |
| F105 | Portfolio-level (multi-asset) backtests | Planned | — | klines | L |  |  |
| F141 | Tick strategies: stacked-imbalance, absorption fade, sweep+OBI | Tested | TBT | recordings / historical trades | M | tickBacktest.test.ts |  |

## Replay

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F106 | Record live trades + order book (IndexedDB) | Implemented | REPLAY › record | recorded | M |  |  |
| F107 | Deterministic replay with speed, pause, step, seek | Verified | REPLAY · data/replay.ts | replay | L | replay.test.ts |  |
| F108 | Historical trade-window replay (REST) | Verified | REPLAY › Historical trades | historical trades | M |  |  |

## Paper trading

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F109 | Simulated account, positions, P&L, fees | Verified | PAPER · paper/engine.ts | simulated | L | engines.test.ts › PaperEngine |  |
| F110 | Order types: market, limit, stop, stop-limit; GTC/IOC/FOK; post/reduce-only | Tested | PAPER | simulated | M |  |  |
| F111 | Fills by walking live L2 book; queue model for limits | Verified | PAPER | simulated | M |  |  |
| F112 | Brackets / OCO | Tested | PAPER › TP/SL | simulated | M |  |  |
| F113 | Funding on perps at real funding times | Implemented | paper/instance.ts | simulated | S |  |  |
| F114 | Risk limits (order size, notional, daily loss, margin) | Tested | PAPER › Account | simulated | S |  |  |
| F115 | Execution log & equity curve | Implemented | PAPER | simulated | S |  |  |
| F116 | Real-money execution | Planned | — | exchange API keys | XL |  |  |

## Terminal

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F117 | Command line with mnemonics (FN, SYMBOL FN) | Verified | top bar · workspace/commands.ts | — | M | commands.test.ts |  |
| F118 | Command palette (Ctrl+K) with recents & favourites | Implemented | Ctrl+K | — | M |  |  |
| F119 | Market monitor (WEI) & heat map (IMAP) | Verified | WEI | Binance REST | S |  |  |
| F120 | Screener (MOST/EQS analogue) | Verified | SCRN | Binance REST | M |  |  |
| F121 | News aggregator with search & topic tags (N/TOP/NSE) | Verified | N | public RSS (proxy) | M |  | Headlines/summaries only; needs dev/desktop proxy. |
| F122 | Instrument description (DES) | Implemented | DES | Binance exchangeInfo | S |  |  |
| F123 | Alerts (price, formula, order-flow, funding) + log, sound, desktop notifications | Implemented | ALRT | live | M |  |  |
| F124 | Economic calendar (ECO) | Blocked by external limitation | — | paid | M |  |  |
| F125 | Bloomberg proprietary news, research, chat, fundamentals | Blocked by external limitation | — | licensed | XL |  |  |

## Workspace

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F126 | Split/tab docking layout with drag-and-drop | Tested | workspace | — | L |  |  |
| F127 | Resizable panels | Implemented | gutters | — | S |  |  |
| F128 | Multiple named workspaces + 5 presets, persistence & restore | Implemented | workspace tabs | — | M |  |  |
| F129 | Link groups (symbol & crosshair sync) | Implemented | tab colour squares | — | M |  |  |
| F130 | Pop-out window for multi-monitor | Implemented | tab menu › Pop out | — | M |  |  |
| F131 | Workspace import/export (JSON) | Implemented | workspace menu | — | S |  |  |

## Data

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F132 | Data provenance registry & diagnostics (DIAG) | Verified | DIAG · status bar · badges | — | M |  |  |
| F133 | Binance depth sync with sequence-gap detection & resync | Verified | data/binance.ts · DepthSync | L2 | M | orderbook.test.ts |  |
| F134 | Reconnecting WebSockets with back-off, fail-over hosts, stale watchdog | Implemented | data/ws.ts | — | M |  |  |
| F135 | REST rate limiting & retry (429/418) | Implemented | data/ws.ts | — | S |  |  |
| F136 | Bybit / OKX streaming connectors (trades, books) | Verified | data/venues.ts (BYBIT:, OKX:) | WS | L | venues.test.ts |  |
| F137 | Coinbase L2 + matches stream; L3 snapshot polling | Verified | data/venues.ts (COINBASE:) · DOM › MBO | L2 + L3 snapshots | L | venues.test.ts | L3 WebSocket requires auth; snapshots are polled (orders between polls not observed). |
| F138 | Generic feed interface & multi-venue instrument registry | Tested | data/feeds.ts · data/instruments.ts | — | M | venues.test.ts |  |

