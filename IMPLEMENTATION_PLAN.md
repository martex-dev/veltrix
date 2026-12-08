# Implementation Plan

Derived from the research dossiers (`research/`) and technical dependencies. ✅ = done in session 1 (2026-11-28/29).

## Phase 0 — Research ✅ (continuing)
- ✅ Dossiers for all six platforms from official docs (Bookmap KB, Sierra Chart docs, Jigsaw daytradr manual, MotiveWave docs, DeepCharts help center, Bloomberg function lists).
- ✅ Data-source verification (CORS, routes, payloads) for Binance, Bybit, OKX, Deribit, Coinbase, Kraken.
- ⏳ Gaps tracked in `research/RESEARCH_GAPS.md`.

## Phase 1 — Foundations ✅
- ✅ Core types, provenance model, emitter, formatting.
- ✅ Resilient WS, REST retry/rate limiting.
- ✅ Order book + sequence-validated depth sync.
- ✅ Trade store; MarketSession hub; backfill merge.
- ✅ Workspace (layout tree, docking, link groups, persistence, presets, import/export, pop-out).
- ✅ Command line + palette.

## Phase 2 — Order flow core ✅
- ✅ Footprint engine (7 bar types) + analytics; panel.
- ✅ Heatmap history + renderer.
- ✅ DOM engine + ladder.
- ✅ Tape (reconstructed) + pace.
- ✅ Flow detectors, OBI, sentiment, regime; dashboard.
- ✅ Volume profile / TPO / VWAP.

## Phase 3 — Options & derivatives ✅
- ✅ Black-76, Greeks, IV; chain analytics; GEX with assumptions; flow; strategy builder; DVOL.
- ✅ Funding/OI/LS/taker/basis/liquidations; cross-exchange.

## Phase 4 — Quant ✅
- ✅ Indicators (35) + VFL; stats; backtester; optimisers; WF; MC; saved runs; research & correlation panels.

## Phase 5 — Execution & terminal ✅
- ✅ Paper engine & panel; alerts; monitor/heat map/screener/news/DES; replay & recording; diagnostics; feature registry.

## Phases 6+ — Sessions 2–18 ✅
Everything built since is listed per session in ROADMAP.md; status per feature in FEATURE_REGISTRY.md.

## Next
See [ROADMAP.md](ROADMAP.md).
