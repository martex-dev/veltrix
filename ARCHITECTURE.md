# Architecture

```
┌──────────────────────────────── UI (React, canvas) ────────────────────────────────┐
│ shell: command line · palette · workspace tabs · docking layout · status bar       │
│ panels (lazy-loaded): HM FP DOM QR OF VAP GP OMON OVDV GEX OFLOW OSB DERIV WEI …   │
│   └─ read engines on requestAnimationFrame (dirty-checked, fps-capped)             │
├──────────────────────────── workspace/ (zustand, persisted) ───────────────────────┤
│ layout tree (split/tabs) · panels · link groups · crosshair sync · commands        │
├──────────────────────────────── data/ ─────────────────────────────────────────────┤
│ SessionManager ─ MarketSession (one per instrument, ref-counted, shared)           │
│   feed (BinanceFeed | ReplayController) → ingestTrade / ingestSnapshot / ingestDiff│
│   ├─ TradeStore (columnar ring buffer, 1.5M trades)  ← single source of truth      │
│   ├─ OrderBook + DepthSync (sequence-validated L2)                                 │
│   ├─ DomEngine · TapeEngine · HeatmapHistory · FlowDetector · VwapCalc             │
│   ├─ Recorder (IndexedDB)                                                          │
│   └─ sessionHooks → PaperEngine, AlertEngine (exactly once per event)              │
│ connectors: binance (spot, USD-M), deribit (options), crossex (Bybit/OKX), news    │
│ provenance registry · ReconnectingWS · getJSON (retry/429) · RateLimiter          │
├──────────────────────────── engines/ options/ quant/ paper/ (pure TS) ────────────┤
│ footprint · profile/TPO/VWAP · indicators (142) · formula (VFL) · orderflow        │
│ black76/IV · chain analytics/GEX · stats/VaR · backtest · optimise/WF/MC · paper   │
└────────────────────────────────────────────────────────────────────────────────────┘
```

## Principles
1. **Engines are pure and network-free.** Everything under `engines/`, `options/`, `quant/`, `paper/engine.ts` is deterministic TypeScript with no I/O — that is what makes it testable and what makes replay deterministic.
2. **One ingest path.** Live feeds and replays call the same `MarketSession.ingest*` methods. A recording replays through exactly the code that processed it live.
3. **Trades are the source of truth; everything else is derived.** Footprints, bars, profiles, tape, VWAP are rebuilt from the `TradeStore` whenever a parameter changes.
4. **Integer price indices.** All aggregation keys are `pi = round(price / tick)`; float drift can never split a level.
5. **Provenance everywhere.** Every connector registers its streams (`data/provenance.ts`) with source, type, timestamp precision, update frequency, coverage, limitations and live status. Panels show badges; `DIAG` shows the full table.
6. **Shared sessions.** Panels acquire sessions by instrument id (ref-counted, 30 s grace period; instruments with paper orders, positions or alerts are held by `data/keepOpen.ts`, D50); five panels on BTCUSDT share one WebSocket pair and one book.
7. **Rendering budget.** Canvas panels redraw only when their engine version changes, capped per panel (heatmap 30 fps, footprint 20, DOM 24, analytics on demand). The heatmap keeps a ring of pixels on an absolute time grid and repaints only what is new (D49); one panel's data-driven redraws are limited to 15 % of the main thread.
8. **Hidden windows keep working.** Timers behind feeds, alerts and paper orders come from `core/clock.ts` (worker-driven, D47). Use `every`/`after` from there, not `setInterval`/`setTimeout`, for anything that must run while the window is covered.

## Data flow details
- **Binance spot**: one combined socket (`aggTrade` + `depth@100ms`).
- **Binance USD-M**: depth on `/public`, market data (`aggTrade`, `markPrice@1s`, `forceOrder`, `kline`) on `/market` (route split verified 2026-11-29).
- **Depth sync** (`DepthSync`): buffer diffs → REST snapshot → drop stale → first diff must straddle the snapshot id → contiguity (`U == prev u + 1` spot, `pu == prev u` futures) → any break = gap → automatic resync.
- **Backfill**: on the first live trade, REST `aggTrades` are paged backwards (default 20 min) and merged in front of live data; panels rebuild on the `reset` event.
- **Heatmap history**: the book is sampled every 250 ms into a ring buffer (14,400 columns ≈ 1 h at 250 ms… up to 4 h when the book is quiet), stored as changes with a full column every 64 (D48), with an auto bucket ≈ 0.002 % of price. Time before the first column is drawn hatched: "no order-book history".

## Modules
| Module | Files |
|---|---|
| Application shell | `ui/shell/App.tsx`, `ui/shell/Layout.tsx`, `main.tsx` |
| Workspace management | `workspace/store.ts`, `workspace/commands.ts` |
| Charting engine | `ui/canvas/draw.ts`, `ui/panels/ChartPanel.tsx` |
| Footprint engine | `engines/footprint.ts` (incl. Sierra pullback column), `engines/deepIndicators.ts` (dynamic POC, divergence, stop spotter, imbalance rejector) |
| DOM engine | `engines/dom.ts`, `engines/orderbook.ts` |
| Heatmap engine | `engines/heatmap.ts` |
| Time & sales | `engines/tape.ts` |
| Order-flow analytics | `engines/orderflow.ts`, `engines/profile.ts` |
| Indicator engine & scripting | `engines/indicators.ts`, `engines/formula.ts` |
| Market data infra | `data/ws.ts`, `data/provenance.ts`, `data/session.ts`, `core/shared.ts` (one SessionManager / paper account / provenance registry for all windows) |
| Exchange integrations | `data/binance.ts`, `data/deribit.ts`, `data/crossex.ts`, `data/news.ts` |
| Options & derivatives analytics | `options/blackscholes.ts`, `options/analytics.ts` |
| Quant research / backtesting / strategies | `quant/stats.ts`, `quant/backtest.ts`, `quant/optimize.ts`, `quant/strategies.ts` |
| Paper trading & journal | `paper/engine.ts`, `paper/instance.ts`, `paper/journal.ts`, `paper/day.ts` |
| Studies, patterns, levels, scanner | `engines/studies.ts` (all), `engines/studyLib.ts`, `engines/patterns.ts`, `engines/levels.ts`, `engines/scan.ts` |
| Spreadsheet | `quant/sheet.ts` (pure), `ui/sheetData.ts` (market functions) |
| Scripts | `engines/script.ts` (runtime), `engines/scriptWorker.ts` (sandbox), `ui/scriptHost.ts` (feeds, drawing, SIM orders) |
| Multibooks | `data/aggregate.ts` (`AGG:` USDT perps, `AGGS:` spot with USDT→USD conversion) |
| Desktop | `electron/main.cjs`, `scripts/package-desktop.mjs` |
| Alerting | `alerts/alerts.ts` |
| Persistence | localStorage (workspaces, paper account, alerts, BT runs), IndexedDB (`data/recorder.ts`) |
| Replay | `data/replay.ts` |
| Diagnostics | `DIAG` panel, status bar |
| Feature registry | `registry/features.ts`, `scripts/gen-registry.ts` |

## Extension points
- **New exchange**: implement a feed with `onTrade/onSnapshot/onDiff` (see `BinanceFeed`) and register provenance; `MarketSession` is exchange-agnostic.
- **New panel**: add to `ui/panels/registry.tsx` — it becomes available in the palette, command line, tab menus and presets.
- **New study**: add a `StudyDef` to `EXTRA_STUDIES` in `engines/studyLib.ts`, write VFL in the Study Editor, or a script in `SCRIPT`.
- **New strategy**: add to `quant/strategies.ts` or use formula strategies.
