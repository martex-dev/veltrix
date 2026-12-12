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

## Done in session 8
- ✅ Research: Sierra Market Depth Historical Graph & Chart Replay, MotiveWave strategy pages (19 read, 10 with full rules); Bookmap knowledge base is client-rendered (gap).
- ✅ Profiles: peaks & valleys sensitivity, swing (zig-zag) profiles, volume-based split profiles; footprint developing POC/VA.
- ✅ Big Trades tiers on the heatmap; depth history max/last option.
- ✅ 10 MotiveWave strategies + 8 studies; replay jump-by-trades, skip gaps, 1k×/4k×.
- ✅ `npm run package:zip`.

## Done in session 9
- ✅ Bookmap add-ons researched in a browser and built: Absorption, Sweeps, Liquidity Tracker, Stops & Icebergs accumulation.
- ✅ Drawing tools: channel, Fib extension, Gann fan, notes. PORT parameters + optimisation. Big Trades on chart and footprint.
- ✅ Window/taskbar icon.

## Done in session 10
- ✅ Bookmap Liquidity Marker, Max Liquidity Levels, Outside Liquidity.
- ✅ Drawing editing (select / move / delete) and alerts on horizontal and trend lines.
- ✅ Burst alerts with Bookmap-style message templates.
- ✅ Accessibility pass: keyboard tabs, radio groups, named regions, live alerts, reduced motion.

## Done in session 11
- ✅ Research: Bookmap DOM Pro and Trade Impact; Trade Impact built on Coinbase order ids.
- ✅ DOM Pro: VPS/VPB/VPD with range reset, depth highlight ≥ % of average, PIQ column, theo (breakeven) price, click offset and single-click move.
- ✅ Drawing endpoint handles, colours, channel-edge alerts.
- ✅ Data tables for DOM / profile / footprint / chart / heatmap; soak-test script and a 30-minute run of the packaged app.

## Done in session 12
- ✅ Research: Bookmap Tradermap Pro and Trading Statistics.
- ✅ Trading Statistics for the paper account (TSTAT); MBO Lens with cancelled book (MBOL, Coinbase).
- ✅ Coverage pass: 8 "Implemented" features now unit-tested; 8-hour heavy soak started (`scripts/soak.mjs --app --heavy`).

## Done in session 13
- ✅ Research: Bookmap Large Trades Alert and Execution Pro.
- ✅ Order automation on the paper account (breakeven, trailing stop, cancel all on flat); Large Trades alerts on tapes or trades.
- ✅ Tests for volatility regime, block-trade threshold and workspace import (import now re-ids panels and validates the file); paper settings now persist without a trade.

## Done in session 14
- ✅ Execution Pro: resize exits on scale-out, cancel rest after a partial fill.
- ✅ Paper engine fixes: reduce-only enforced at fill time, brackets on partial fills, OCO groups restored with the account (D45).
- ✅ Alert engine wiring tests; soak harness keeps samples from interrupted runs and measures retained heap.

## Done in session 15
- ✅ Render cost per panel (Data Diagnostics) and `scripts/render-cost.mjs`; heatmap draw 329 → 108 ms/s on a full 5-minute view (D46).
- ✅ Tests for IV rank, funding normalisation, anchored/delta profiles, top-of-book selection.

## Done in session 16
- ✅ Hidden or covered windows keep full speed (worker timers + Electron switch, `scripts/background.mjs`, D47).
- ✅ Heatmap history 11× smaller (D48); heatmap drawing incremental (D49): Order Flow 65 → 24 % busy after 5 minutes.
- ✅ Second soak recorded (160 of 480 min); harness reports an app that was closed; `scripts/memory.mjs`.
- ✅ Exchange request limits: host-wide waiting, partial backfills kept.

## Done in session 17
- ✅ Every remaining "Implemented" feature with logic reviewed, then tested or verified live (26; only the app icon is left). More than 20 bugs fixed on the way, see D50–D54 and the commit.
- ✅ Soak run 3 recorded: 71 undisturbed minutes of 480.
- ✅ Desktop: workspace renaming and chart notes work (Electron has no `prompt`).

## Done in session 18
- ✅ Uninterrupted 8-hour soak (run 4): memory level after 80 minutes, see TESTING.md.
- ✅ 142 studies, harmonic and Elliott patterns, market scanner, 29 more drawing tools, important levels.
- ✅ Footprint statistics, more bar types, heatmap tools, gauges, market statistics.
- ✅ OVME, CONE, PAIR, VOLF, ALLOC, EVNT; HP, SEAG, BTMM, EMI, FXC, MOV, ECO.
- ✅ Trading from chart, heatmap and ladder; exit strategies; journal; alerts that place simulated orders.
- ✅ Spreadsheet with live formulas (SHEET) and JavaScript scripts (SCRIPT).

## Done in session 19
- ✅ Heatmap redone: log colours, walls with age, calmer bubbles and marks, hover read-out, automatic time and price range, zoom at the pointer.
- ✅ Footprint: semantic zoom, context behind the bars, order book on the price axis, row grouping, CVD pane, hover box.
- ✅ Charcoal theme, one-row toolbars, price highlighted across panels, Flow Desk workspace.

## Done in session 20
- ✅ The user's order-flow checklist gone through item by item; what was missing was added:
- ✅ Tick chart against bid and ask, trades outside the quote on the tape, best quotes recorded for replay.
- ✅ Session, RTH/ETH, week and multi-day profiles with naked POCs, TPO side by side, VWAP to ±3σ, anchoring from swings and events.
- ✅ Order buttons and balance bar on the ladder, CVD divergences with alerts, stacked-imbalance zones, linking across windows, script alerts and arrays.

## Done in session 21
- ✅ Windows installer with desktop icon and automatic updates, published on GitHub.
- ✅ Layouts, simulated account and recordings survive a restart of the desktop app (it used a new address each time).

## Done in session 22
- ✅ Interface redesign (D68): quiet chrome, data-source dots, line icons, new interface type, roomier toolbars and frames. Released as 1.1.0 through the automatic update.

## Done in session 23
- ✅ Data palette (D69): calmer heatmap ramp, toned anomaly colours, balanced buy/sell pair, chart legend plates, footprint zones as bands, Flow Desk proportions. Released as 1.2.0.

## Done in session 24
- Six more live venues with full books and trades: Kraken, Bitstamp, Bitfinex, Upbit, Hyperliquid, Bitget (D70).
- Spot Multibook over five USD books; Bitget joins the perpetual Multibook.
- Venue Lens (XVEN): one asset on eleven venues in USD, premiums, depth, taker flow, spot against perpetual delta, lead/lag; Coinbase and Korea premium history.
- Funding, OI and basis on nine venues; liquidations from Binance, OKX and Bitfinex in one feed; EMI with twelve venues.
- Market Context (CTX): Fear & Greed, market cap and dominance, stablecoin supply, Bitcoin network, macro with correlation to BTC, US Treasury curve.
- Local data relay for public sources without CORS.

## Next
No feature from the dossiers that free data allows is knowingly missing. What would add value now:
1. Use in daily work: corrections to defaults and layouts.
2. **Code signing** of the installer (needs a certificate).

## Out of reach
- Unpublished vendor logic: Deep Wall, V-Tracker, Deep-M Effort.
- Paid or licensed data: DeepGamma, historical L2 and option chains, Bloomberg news and fundamentals.
- Real-money execution: left out by decision.

## Research backlog
See [research/RESEARCH_GAPS.md](research/RESEARCH_GAPS.md).
