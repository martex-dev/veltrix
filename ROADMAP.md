# Roadmap

Ordered by dependency and value. Order flow, options and quant stay first-class.

## Done in session 2
- ✅ Bybit, OKX, Coinbase streaming connectors; generic feed interface; multi-venue symbol picker.
- ✅ Multibook (aggregated USDT-perp book + venue-tagged tape + venue liquidity share).
- ✅ Order counts per level (OKX live) and Coinbase market-by-order snapshots (largest order / counts).
- ✅ Tick-level backtesting on recordings and historical trade windows (TBT).

## Next (v0.3)
1. **Coinbase maker-order analytics**: use public `matches` maker/taker order ids with L3 snapshots to track how much of a known resting order executed (true large-order consumption).
2. **Multibook for spot** (Binance spot USDT + Coinbase USD with explicit USDT/USD conversion from a quoted rate) as a separate, labelled aggregate.
3. **Tick backtest extensions**: limit-order strategies with queue model, parameter sweeps, walk-forward on recordings.
4. **Footprint**: remaining Sierra colouring methods, pullback columns, composite/split/merge profiles, anchored VWAP & anchored profile by click.
5. **Web Workers** for footprint rebuilds and optimisation; performance benchmark suite (synthetic 10k msg/s).
6. **Desktop shell (Tauri or Electron)**: native multi-window with shared sessions, RSS proxy in main process, file-system recordings.

## Later (v0.3+)
- Portfolio-level backtests, factor research notebook, feature engineering & signal research workspace.
- Summary tape, stop-run detector, DOM power meters, market-replay of options flow.
- Elliott-wave/harmonic scanners (zig-zag based heuristics), study-condition scanner across symbols.
- Historical options analytics where free data appears; macro calendar if a CORS-friendly source is found.
- Playwright E2E suite, component tests, accessibility pass.
- Optional real-money execution adapters (isolated module, off by default).

## Research backlog
See [research/RESEARCH_GAPS.md](research/RESEARCH_GAPS.md).
