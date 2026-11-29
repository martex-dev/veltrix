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

## Next (v0.5)
1. Installer/packaging for the desktop app and cross-window session sharing (one data connection per instrument for all windows).
2. **Multibook for spot** (Binance spot USDT + Coinbase USD with explicit USDT/USD conversion from a quoted rate) as a separate, labelled aggregate.
3. **Tick backtest extensions**: limit-order entries with the queue model, walk-forward on recordings, multi-recording batches.
4. **Footprint**: remaining 14 Sierra colouring methods, pullback columns, composite/split/merge profiles, anchored volume profile.
5. **Workers** for live footprint rebuilds and tick backtests; performance benchmark suite (synthetic 10k msg/s).

## Later (v0.3+)
- Portfolio-level backtests, factor research notebook, feature engineering & signal research workspace.
- Summary tape, stop-run detector, DOM power meters, market-replay of options flow.
- Elliott-wave/harmonic scanners (zig-zag based heuristics), study-condition scanner across symbols.
- Historical options analytics where free data appears; macro calendar if a CORS-friendly source is found.
- Playwright E2E suite, component tests, accessibility pass.
- Optional real-money execution adapters (isolated module, off by default).

## Research backlog
See [research/RESEARCH_GAPS.md](research/RESEARCH_GAPS.md).
