# MotiveWave — Research Dossier

Research date: 2026-11-28. Sources read: motivewave.com/order-flow-trading.htm, products/products.htm (editions), docs.motivewave.com — llms.txt index, volume-imprint, time-price-opportunity (TPO), depth-of-market, dom-history (Order Heatmap), replay-mode, scanner, strategy-back-testing, bar-sizes, elliott-wave, tool-bar, components, studies A–Z index.

## Editions
Community (free; 280+ studies, Java SDK, replay) → Standard (live trading, non-linear & second bars, cloud workspaces, advanced multi-symbol replay, trade report) → Order Flow (order flow pack, advanced DOM, trade copier) → EW Lite → PRO (multi-broker, strategy automation, **backtesting**, harmonic & study scanners, auto harmonics, custom instruments, gauges, desktops) → Ultimate (advanced Elliott Wave, EW scanner, Hurst cycles).

## 1. Order Flow Studies Pack (11)
Bid/Ask Volume · Big Trades · Cumulative Delta · Delta Volume · Depth of Market · DOM History (Order Heatmap) · DOM Power · Speed Gauge · Speed of Tape · TPO · Volume Imprint. Also: Iceberg Tracker (Rithmic only), Fair Value Gaps.

### Volume Imprint (footprint)
5 types: **Profile, Bid/Ask, Ladder, Delta, Volume**; two imprints per bar; summary profile over visible bars / day / week / month. General: tick interval (price grouping), align, RTH only, recalc on close. Display: open/close, bid/ask shading, **naked POC line**, max width. **Imbalance: up to 3 levels, delta filter, absorption level**, bid/ask outlines. Value area (default 70%). Totals rows: volume, AVAP, delta, cumulative delta, delta change, min/max delta, delta %. Min/max trade size filter, aggregate period.

### TPO
Timeframe, tick interval, sub-interval (letter period), RTH only; cell gradient, ETH colour, split RTH/ETH, POC by time or volume, letters, open/close markers, row totals, midpoint, **IB range + extensions**, value area by time or volume, volume profile overlay, split & merge profiles.

### DOM
21 columns incl. P/L, bid, price, ask, volume, orders, @Ask/@Bid, counts, deltas, LTQ, notes. Ticks-per-row aggregation with rounding modes, recentre, update interval 100ms, MBO view, position-in-queue marker, templates, click-trading, OCO, exit strategies.

### Order Heatmap (DOM History)
Shades historical DOM sizes at each bar's end; max depth, min qty, max history, extend latest, gradient colours.

### Others
Big Trades (size-scaled circles, aggregation), Speed of Tape (interval s), Speed Gauge (up to 4), Cumulative Delta (daily reset), Iceberg Tracker (fill-size & fill-count thresholds, 3 alert levels).

## 2. Replay
Start date; rewind / play / step to next bar / fast-forward / stop; minute data (4 synthetic ticks per bar) or tick data; step until price change; real delays with speed factor; replay account with commissions; linked charts.

## 3. Strategy backtesting & optimisation
Back Test / Optimize / **Walk Forward** (optimize period, WF period, anchored option). Optimizers: **Exhaustive** and **Genetic**. Execution: commissions, slippage (ticks). Results: summary, chart, reports, periods, trades, executions. 32 built-in strategies (MA cross, PSAR, RSI-with-RSI, three-bar inside bar, etc.).

## 4. Scanner
Elliott Wave (waves 2,3,4,5,E), harmonic XABCD patterns (Gartley, Bat, Butterfly, Shark, AB=CD, 5-0), **study conditions** (crosses above/below, lookback, all/any) with result score.

## 5. Elliott Wave
Manual components, Auto Wave, Auto Analyze, Auto EW study, EW scanner; Hurst cycles. Fibonacci tools; Pesavento; Lucas time series.

## 6. Bar sizes
Linear time (incl. seconds), Range, Renko / Hybrid Renko, Tick, Volume, Point & Figure, No bars. Semi-log / percent charts.

## 7. Study library (~300)
Includes Sharpe, Sortino, Calmar, Omega, Treynor, Information ratio, Martin, Ulcer, Upside potential (performance statistics as studies), Seasonality, Correlation, Spearman, Kurtosis, Hurst, plus the usual TA set (see SIERRA_CHART_RESEARCH for overlap).

## 8. Workspace
Workspaces/desktops, docking, linking, component templates, object viewer, drawing tool properties with visibility per bar size, toolbar config.

## Crypto applicability
All analytical features reproducible. Elliott Wave auto-count is heuristic (zig-zag based); label as such.

## Session-7 additions (docs.motivewave.com, read 2026-11-29 — the old motivewave.com/studies URLs now redirect there)
- **DOM Power** (user-guide/volume-order-flow-analysis-guide/dom-power): records the history of total bid size and total ask size from the depth of market from the moment the study/DOM is opened (no earlier history); plotted as bars — asks above zero, bids below — plus delta = bid size − ask size. No inputs documented.
- **Big Trades** (A–B studies): trades ≥ a minimum size from tick data; *Aggregate Period (ms)* merges same-price, same-aggressor prints inside the window; up to **5 minimum-size tiers**; outline circle / rectangle / rounded / none; separate font & colours for @ask and @bid; shapes sized by volume, larger drawn on top; caps of 25k computed / 500 drawn.
- **Iceberg Tracker** (I–J studies): needs **MBO with fill ids (Rithmic only)**; flags a price after *Min Fills* fills of at least *Min Fill Qty*; red line = hidden seller (ask), green = hidden buyer (bid); fill markers, fill counts, up to 3 alert size thresholds per side. → Crypto: only Coinbase exposes order ids publicly (Veltrix already tracks fills of known resting orders, D19); Binance/Bybit/OKX icebergs stay heuristic.
- **Strategies**: ~30 built-in, indicator-based (MA Cross, PSAR, Fisher Transform, Vortex, Coppock, Elder Ray, Klinger, Twiggs Money Flow, VIDYA, Three-Bar Inside Bar, …) with Automatic/Manual modes, trade lots, two session windows, close-on-session-end; Trade Manager with up to 3 exits + stop. No order-flow strategies in the list.
