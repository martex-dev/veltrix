# Decision Log

## D1 — Browser-native TypeScript app first; desktop shell later (2026-11-28)
**Context:** Need live L2 + trades from multiple exchanges, heavy rendering, quant compute.
**Finding:** Binance, Bybit, OKX, Deribit, Coinbase and Kraken public REST/WS all return permissive CORS headers (verified with `Origin: http://localhost:5173`).
**Decision:** Vite + React + TypeScript running entirely in the renderer. No backend for market data. Electron/Tauri shell deferred (adds multi-window OS integration and removes the need for the dev RSS proxy) — the app already supports pop-out windows.
**Alternatives:** Python backend (FastAPI) for data/quant — rejected for v0.1: doubles the stack, adds latency hops, and the quant workloads here (≤ 10⁴ bars, ≤ 10³ backtests) run in milliseconds in JS. Revisit for tick-level research over months of data.

## D2 — Custom Canvas2D rendering instead of a charting library
Heatmaps, footprints and ladders need per-cell control that general charting libraries do not expose. `ImageData` + LUT for heatmaps; immediate-mode canvas for the rest. DPR-aware, dirty-checked rAF loops.

## D3 — Integer price indices everywhere
`pi = round(price / tick)` for every map key. Eliminates float-keyed level splits; `OrderBook.toPrice` rounds to tick decimals for display.

## D4 — Trade store as source of truth; derived engines rebuildable
Footprint/bars/profiles are recomputed from a columnar ring buffer when parameters change; enables deterministic replay and parameter exploration.

## D5 — Black-76 for Deribit options, r = 0
Deribit prices options off the same-expiry future (`underlying_price`) and reports zero interest rate. Greeks are computed by Veltrix from mark IV and labelled *calculated*. Normal CDF uses Hart's double-precision algorithm (an initial 1.2e-7 approximation failed finite-difference Greek tests and was replaced).

## D6 — Explicit dealer-positioning assumptions for GEX
Exchanges do not publish who is long/short OI. Three selectable assumptions (classic calls+/puts−, dealers short all, signed by observed taker flow); the active assumption is printed above the chart and the panel is badged ESTIMATE.

## D7 — Heuristics are typed as heuristics
`FlowEvent.certainty: 'observed' | 'heuristic'`. Icebergs (MBP), absorption, exhaustion are heuristic; large trades, sweeps (one matching timestamp across levels), pulled liquidity (size removed without executions) are observed. No event claims intent (no "spoofing" labels).

## D8 — Reconstructed tape by matching timestamp
Crypto matching engines stamp all fills of one taker order with the same time; consecutive same-side prints at the same ms are merged. Documented as *reconstructed*.

## D9 — Backtester fills at next bar open, stop-first ambiguity rule
Strategy callbacks receive arrays sliced to bar *i*; orders fill at bar *i+1* open. When a bar touches both stop and target, the stop is assumed first. All assumptions are returned with each result and shown in the UI.

## D10 — Binance USD-M WebSocket route split (2026-11-29)
Legacy `fstream.binance.com/stream` stopped delivering `aggTrade`/`kline`. Verified: depth on `/public`, market data on `/market`. Perp feeds now use two sockets.

## D11 — Depth sync "first event" rule after a fresh snapshot
If no buffered diff straddles the snapshot id, the next live diff must satisfy the straddle rule rather than the `pu` continuity rule. The original implementation produced spurious gaps (7 in 15 s live); fixed with regression tests.

## D12 — Backfill merges in front of live data
Live trades are ingested immediately; the REST backfill is merged ahead in time order when it completes and panels rebuild — panels are never blank while backfilling.

## D13 — News via allow-listed proxy
RSS lacks CORS. The Vite dev/preview server proxies only five hard-coded feed URLs (no open proxy). The desktop shell will do the same in the main process.

## D14 — VFL instead of eval-based scripting
A hand-written tokenizer/Pratt parser evaluates vectorised expressions safely (no `eval`/`Function`). TypeScript extension points remain for full custom code.
