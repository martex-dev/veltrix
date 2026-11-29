# Roadmap

Ordered by dependency and value. Order flow, options and quant stay first-class.

## Done in session 2
- ✅ Bybit, OKX, Coinbase streaming connectors; generic feed interface; multi-venue symbol picker.
- ✅ Multibook (aggregated USDT-perp book + venue-tagged tape + venue liquidity share).
- ✅ Order counts per level (OKX live) and Coinbase market-by-order snapshots (largest order / counts).
- ✅ Tick-level backtesting on recordings and historical trade windows (TBT).

## Done in session 3
- ✅ Coinbase known-order consumption events (maker ids × L3 snapshot); stop-run heuristic.
- ✅ Footprint colouring methods (7), anchored VWAP, summary tape.
- ✅ Tick-backtest parameter sweeps; optimiser & walk-forward in a Web Worker.
- ✅ Electron desktop shell (`npm run desktop`).

## Done in session 4
- ✅ Research: Jigsaw D&S sub-pages, Bookmap columns/icebergs/replay, DeepCharts indicator articles.
- ✅ DOM: Snapshot (Delta/raw), power meters, LTQ, trades-per-price, Clear Trades Timer, clear above/below.
- ✅ Footprint: COT H/L, Δ trades, Vol/s, delta POC, volume clusters, imbalance zones fresh/triggered, UA extension lines.
- ✅ Iceberg refill heuristic; anchored volume profile; passive limit entries in tick backtests; performance benchmark suite.

## Done in session 5
- ✅ Cross-window session sharing (one connection per instrument for every window; verified in Electron).
- ✅ Portable desktop build (`npm run package`), verified by launching the packaged exe.
- ✅ Spot Multibook `AGGS:` with explicit USDT→USD conversion and residual-basis display.
- ✅ Sierra pullback column; DeepCharts Dynamic POC, Divergence Detector, Stop Spotter, Imbalance Rejector.
- ✅ Tick-backtest walk-forward (rolling/anchored) and multi-recording batches.

## Next (v0.6)
1. **Footprint**: remaining 13 Sierra colouring methods (names confirmed), composite/split/merge profiles, Stop Spotter thresholds in the UI.
2. **Workers** for live footprint rebuilds and tick backtests (walk-forward replays the prefix once per combo).
3. **Installer** (MSI/NSIS) and code signing if a free route exists; app icon and version resources.
4. **Research gaps**: Sierra TPO / VbP verbatim inputs, MotiveWave strategies & DOM Power, Jigsaw Auction Vista settings, DeepCharts deep-profile / DeepGamma.
5. Playwright E2E suite (workspace presets, pop-out sharing, replay).

## Later (v0.3+)
- Portfolio-level backtests, factor research notebook, feature engineering & signal research workspace.
- Summary tape, stop-run detector, DOM power meters, market-replay of options flow.
- Elliott-wave/harmonic scanners (zig-zag based heuristics), study-condition scanner across symbols.
- Historical options analytics where free data appears; macro calendar if a CORS-friendly source is found.
- Playwright E2E suite, component tests, accessibility pass.
- Optional real-money execution adapters (isolated module, off by default).

## Research backlog
See [research/RESEARCH_GAPS.md](research/RESEARCH_GAPS.md).
