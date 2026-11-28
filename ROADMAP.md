# Roadmap

Ordered by dependency and value. Order flow, options and quant stay first-class.

## Next (v0.2)
1. **Multibook** — Bybit & OKX streaming connectors (trades + L2) and an aggregated cross-exchange book/heatmap; OKX order counts per level for DOM "Orders" column.
2. **Coinbase L3 (`full` channel)** connector → MBO features: true queue position, large-lot tracker, MBO iceberg detection.
3. **Tick-level backtesting on recordings** — strategies consuming the replay event stream (footprint/DOM signals), queue-aware fills.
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
