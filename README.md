# VELTRIX

A professional crypto **order-flow, derivatives and quantitative-research workstation** — built to unify the capabilities of Bookmap, Sierra Chart, Jigsaw daytradr, MotiveWave, DeepCharts and the publicly reproducible parts of the Bloomberg Terminal, on **free public market data**.

> Everything runs locally in the browser (an Electron/Tauri shell is on the roadmap). No exchange API keys. No paid data. Every number on screen carries its provenance: live, historical, reconstructed, calculated, estimated, simulated, replay or unavailable.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm run desktop    # build + open the Electron desktop app
npm run package    # build + portable desktop folder: release/Veltrix-<os>-<arch>/ (run Veltrix.exe)
npm run package:zip # … plus a single .zip of it for sharing
npm run e2e        # 10 end-to-end checks on the real desktop app (add `-- --packaged` for the portable build)
npm test           # 205 tests (engines, options, quant, replay determinism, venues, tick backtests, indicators, perf)
npm run build      # typecheck + production bundle
npm run registry   # regenerate FEATURE_REGISTRY.md + research/COMPETITIVE_FEATURE_MATRIX.md
```

Requires Node ≥ 23.6 (uses native TypeScript stripping for the registry script). The dev server includes an allow-listed RSS proxy for the news panel.

## What's in it

| Area | Panels (command mnemonics) | Highlights |
|---|---|---|
| **Order flow** | `HM` heatmap · `FP` footprint · `DOM` ladder · `QR` time & sales · `OF` dashboard · `VAP` volume profile/TPO | L2 history heatmap with trade bubbles & COB; footprint with 7 bar types, diagonal/horizontal & stacked imbalances, unfinished auctions, naked POCs, absorption/exhaustion heuristics, per-bar stats; DOM with pulling/stacking net of fills, current/recent traded, click-trading (SIM); Jigsaw-style reconstructed tape & pace of tape; OBI, liquidity sentiment, vol regime, CVD; iceberg/sweep/pulled-liquidity events |
| **Charts** | `GP` | Candles/OHLC/line/area/Heikin-Ashi/Renko, 35 studies, custom VFL formula studies, drawings, log scale, linked crosshair |
| **Options** | `OMON` `OVDV` `GEX` `OFLOW` `OSB` `HIVG` `SKEW` | Deribit chain with Black-76 Greeks (incl. vanna/charm), smile/term/surface/25Δ RR-BF, DVOL IV rank, GEX/DEX/vanna/charm with **explicit dealer assumptions**, live options flow with unusual scoring, multi-leg payoff & scenarios, max pain, P/C |
| **Derivatives** | `DERIV` `FUND` `LIQ` | Funding, OI, long/short, taker ratio, basis, liquidations (sampled), Binance/Bybit/OKX comparison |
| **Venues** | `MB` Multibook · symbol picker venues | Binance spot & USD-M, Bybit, OKX (live order counts), Coinbase (top-50 L2, market-by-order snapshots), Multibook aggregate of USDT perps |
| **Quant** | `QNT` `CORR` `COMP` `BT` `TBT` `STUDY` | Distributions, VaR/CVaR, Hurst, ACF, vol estimators; correlation/beta; event-driven backtester (no look-ahead, fees, slippage, historical funding, stops, vol-target sizing, risk limits), grid & genetic optimisation, walk-forward, Monte Carlo, saved runs; tick-level backtests on recordings/historical trades with latency & paper fills; VFL editor |
| **Terminal** | `WEI` `IMAP` `SCRN` `MOST` `N` `TOP` `DES` `ALRT` | Market monitor & heat map, screener, news with search/tags, instrument description, alerts (price, formula, order-flow events, funding) |
| **Execution** | `PAPER` | Simulated account: market orders walk the live book, limit queue model, stops, brackets/OCO, fees, funding, risk limits, execution log |
| **System** | `REPLAY` `DIAG` `HELP` | Record live trades+book to IndexedDB; deterministic replay with speed/step/seek; historical trade-window replay; provenance diagnostics; feature parity matrix |

### Navigation
- **Command line** (`/` to focus): `FP`, `ETHUSDT FP`, `OMON ETH`, `SOL` (sets link group 1), `HELP`.
- **Palette**: `Ctrl+K` / `F1` — functions, instruments, workspaces, recents, favourites (★).
- **Workspaces**: Order Flow, Options, Quant, Terminal, Execution, Replay, Multibook presets; `Alt+1…9`; export/import JSON.
- **Docking**: drag a tab to a panel edge (split) or centre (stack); drag gutters to resize; right-click a tab → **Pop out** (multi-monitor).
- **Link groups**: the coloured square on a tab cycles its link group; linked panels share instrument and crosshair. Group 4 (pink) follows the replay.

## Project documents
[ARCHITECTURE](ARCHITECTURE.md) · [IMPLEMENTATION_PLAN](IMPLEMENTATION_PLAN.md) · [FEATURE_REGISTRY](FEATURE_REGISTRY.md) · [DATA_SOURCES](DATA_SOURCES.md) · [DECISIONS](DECISIONS.md) · [TESTING](TESTING.md) · [ROADMAP](ROADMAP.md) · [KNOWN_LIMITATIONS](KNOWN_LIMITATIONS.md) · [research/](research/)

Veltrix is an independent implementation. It does not use, copy or redistribute any proprietary code, assets, data or branding of the platforms it was benchmarked against. Nothing in Veltrix is investment advice.
