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

## Done in session 6
- ✅ All 20 Sierra colouring methods (named; interpreted formulas, unit-tested) with an "actual" threshold.
- ✅ Stop Spotter rule inputs; split / merged (composite) volume profiles.
- ✅ Tick backtests (run, sweep, walk-forward, batch) in a Web Worker with a stop button.
- ✅ End-to-end smoke suite on the real desktop app (`npm run e2e`, also `--packaged`); fixed the ＋ menu missing Multibook/Replay.

## Done in session 7
- ✅ Research: Sierra TPO & VbP input lists, MotiveWave DOM Power / Big Trades / Iceberg Tracker / strategy list, DeepCharts profile list & DeepGamma (paid SPX data); Jigsaw Auction Vista pages gone (404).
- ✅ Point & Figure, Kagi, line-break charts; cumulative depth column on the heatmap.
- ✅ Portfolio backtests (PORT) with rebalancing, attribution and correlation.
- ✅ DOM Power (DOMP); TPO poor high/low + IB extensions; VbP bid/ask volume types and mean ± σ bands.
- ✅ E2E: command line and replay determinism (10 checks).

## Next (v0.8)
1. **Profiles**: peaks & valleys with sensitivity, developing POC/VA, swing (zig-zag) profiles (Sierra VbP "Based on Zig Zag", DeepCharts Deep Swing Profile), "specified volume per profile".
2. **Big Trades** tiers (MotiveWave: aggregate window, up to 5 size tiers) on heatmap and chart.
3. **Installer** (MSI/NSIS) and code signing if a free route exists; app icon and version resources.
4. Remaining research: Sierra Market Depth Historical Graph & Chart Replay, MotiveWave per-strategy pages & drawing tools, DeepCharts help-center profile inputs, Bookmap add-on pages.
5. Strategy library: port the indicator strategies MotiveWave ships (PSAR, Fisher, Vortex, Coppock, Elder Ray…) to the bar backtester.

## Later (v0.3+)
- Portfolio-level backtests, factor research notebook, feature engineering & signal research workspace.
- Summary tape, stop-run detector, DOM power meters, market-replay of options flow.
- Elliott-wave/harmonic scanners (zig-zag based heuristics), study-condition scanner across symbols.
- Historical options analytics where free data appears; macro calendar if a CORS-friendly source is found.
- Playwright E2E suite, component tests, accessibility pass.
- Optional real-money execution adapters (isolated module, off by default).

## Research backlog
See [research/RESEARCH_GAPS.md](research/RESEARCH_GAPS.md).
