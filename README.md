# VELTRIX

A professional crypto **order-flow, derivatives and quantitative-research workstation** — built to unify the capabilities of Bookmap, Sierra Chart, Jigsaw daytradr, MotiveWave, DeepCharts and the publicly reproducible parts of the Bloomberg Terminal, on **free public market data**.

> Everything runs locally, in the browser or as a Windows desktop app. No exchange API keys. No paid data. Every number on screen carries its provenance: live, historical, reconstructed, calculated, estimated, simulated, replay or unavailable.

![Veltrix: chart, footprint, heatmap, tape and simulated trading on live data](docs/screenshot.png)

![Venue Lens: BTC on eleven venues in USD, next to Market Context](docs/venue-lens.png)

## Download

**[Download Veltrix for Windows](https://github.com/martex-dev/veltrix/releases/latest/download/Veltrix-Setup.exe)** (64-bit, about 110 MB)

Run the file: Veltrix installs for your user without administrator rights, puts an icon on the desktop and opens. It looks for new versions by itself, downloads them in the background and installs them when you close it.

The installer is not code-signed, so Windows may show "Windows protected your PC" the first time: choose *More info*, then *Run anyway*. All trading in Veltrix is simulated. What changed in each version: [CHANGELOG](CHANGELOG.md).

## Build it yourself

```bash
npm install
npm run dev        # http://localhost:5173
npm run desktop    # build + open the Electron desktop app
npm run installer  # Windows installer: release/installer/Veltrix-Setup.exe
npm run package    # build + portable desktop folder: release/Veltrix-<os>-<arch>/ (run Veltrix.exe)
npm run package:zip # … plus a single .zip of it for sharing
npm run e2e        # 15 end-to-end checks on the real desktop app (add `-- --packaged` for the portable build)
npm test           # 695 tests (engines, options, quant, replay determinism, venues, backtests, studies, spreadsheet, scripts, perf)
npm run build      # typecheck + production bundle
npm run registry   # regenerate FEATURE_REGISTRY.md + research/COMPETITIVE_FEATURE_MATRIX.md
```

Requires Node ≥ 23.6 (uses native TypeScript stripping for the registry script). The dev server and the desktop app include an allow-listed proxy for news feeds and the economic calendar.

## What's in it

| Area | Panels (command mnemonics) | Highlights |
|---|---|---|
| **Order flow** | `HM` heatmap · `FP` footprint · `DOM` ladder · `QR` time & sales · `TICK` trades against the quote · `OF` dashboard · `VAP` volume profile/TPO · `GAUGE` speed gauges · `MSTAT` market statistics · `DOMP` DOM power · `MBOL` MBO lens | L2 history heatmap with bubbles, anchored VWAPs, a second instrument and an events list; footprint with 11 bar types, 62 per-bar statistics, imbalances, auction gaps, unfinished auctions, naked POCs, absorption/exhaustion heuristics; DOM with pulling/stacking net of fills and click-trading (SIM); reconstructed tape & pace; iceberg/sweep/pulled-liquidity events |
| **Charts** | `GP` | Candles, OHLC, line, area, Heikin-Ashi, Renko, P&F, Kagi, line break; 142 studies and custom VFL formulas; nearly 40 drawing tools with snapping; harmonic and Elliott patterns; important levels and confluence zones; trading from the chart (SIM) |
| **Options** | `OMON` `OVDV` `GEX` `OFLOW` `OSB` `HIVG` `SKEW` `OVME` `CONE` | Deribit chain with Black-76 Greeks (incl. vanna/charm), smile/term/surface/25Δ RR-BF, DVOL IV rank, GEX/DEX/vanna/charm with **explicit dealer assumptions**, live options flow with unusual scoring, multi-leg payoff & scenarios, max pain, P/C, option calculator, volatility cone and the distribution option prices imply |
| **Derivatives** | `DERIV` `FUND` `LIQ` | Funding, OI, long/short, taker ratio, basis; funding, OI share and basis on nine venues; liquidations from Binance, OKX and Bitfinex in one feed |
| **Venues** | `MB` Multibook · `XVEN` Venue Lens · symbol picker venues | Binance spot & USD-M, Bybit, OKX and Bitfinex (live order counts), Coinbase (top-50 L2, market-by-order snapshots), Kraken (checksum-verified), Bitstamp, Upbit (KRW), Hyperliquid, Bitget; Multibook of USDT perps and a spot Multibook of five USD books; Venue Lens: one asset on eleven venues in USD with premiums, depth, taker flow, lead/lag, Coinbase and Korea premium history |
| **Quant** | `QNT` `CORR` `COMP` `PAIR` `VOLF` `ALLOC` `EVNT` `BT` `PORT` `TBT` `STUDY` | Distributions, VaR/CVaR, Hurst, ACF, vol estimators; correlation/beta; event-driven backtester (no look-ahead, fees, slippage, historical funding, stops, vol-target sizing, risk limits), grid & genetic optimisation, walk-forward, Monte Carlo, saved runs; tick-level backtests on recordings/historical trades with latency & paper fills; pairs and cointegration, GARCH forecasts, portfolio weights, event studies; VFL editor |
| **Terminal** | `WEI` `IMAP` `SCRN` `MOST` `SCAN` `HP` `SEAG` `BTMM` `EMI` `FXC` `MOV` `ECO` `CTX` `N` `TOP` `DES` `ALRT` | Market monitor & heat map, market context (sentiment, stablecoins, Bitcoin network, macro with BTC correlation, Treasury curve), screener, study and pattern scanner, price history, seasonality, rates, exchange volumes, cross rates, movers, economic calendar with reminders, news, alerts that can speak or place simulated orders |
| **Build your own** | `SHEET` `SCRIPT` | Spreadsheet with live market formulas (BDP, BDH, VFL …); JavaScript add-ons on live trades, book and bars, sandboxed |
| **Execution** | `PAPER` `TSTAT` `JRNL` | Simulated account: market orders walk the live book, limit queue model, stops, if-touched, trailing and chasing orders, OCO, exit strategies sized from risk, fees, funding, risk limits; trading statistics; journal with calendar, playbook, what-if rules and a day overview |
| **System** | `REPLAY` `DIAG` `HELP` | Record live trades+book to IndexedDB; deterministic replay with speed/step/seek; historical trade-window replay; provenance diagnostics; feature parity matrix |

### Navigation
- **Command line** (`/` to focus): `FP`, `ETHUSDT FP`, `OMON ETH`, `SOL` (sets link group 1), `HELP`.
- **Palette**: `Ctrl+K` / `F1` — functions, instruments, workspaces, recents, favourites (★).
- **Workspaces**: Flow Desk, Order Flow, Options, Quant, Terminal, Execution, Replay, Multibook presets; `Alt+1…9`; export/import JSON.
- **Docking**: drag a tab to a panel edge (split) or centre (stack); drag gutters to resize; right-click a tab → **Pop out** (multi-monitor).
- **Link groups**: the coloured square on a tab cycles its link group; linked panels share instrument and crosshair, also across pop-out windows; panels with “sync” on share the bar size too. Group 4 (pink) follows the replay.

## Project documents
[CHANGELOG](CHANGELOG.md) · [ARCHITECTURE](ARCHITECTURE.md) · [IMPLEMENTATION_PLAN](IMPLEMENTATION_PLAN.md) · [FEATURE_REGISTRY](FEATURE_REGISTRY.md) · [DATA_SOURCES](DATA_SOURCES.md) · [DECISIONS](DECISIONS.md) · [TESTING](TESTING.md) · [ROADMAP](ROADMAP.md) · [KNOWN_LIMITATIONS](KNOWN_LIMITATIONS.md) · [research/](research/)

Veltrix is an independent implementation. It does not use, copy or redistribute any proprietary code, assets, data or branding of the platforms it was benchmarked against. Nothing in Veltrix is investment advice.
