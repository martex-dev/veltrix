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

## Session-8 additions (docs.motivewave.com/strategies/*.md and studies/o-p, e-f, u-v, c-d, k-l)
Common strategy shell: signals are the study's BUY/SELL on the last complete bar; in both-direction mode buy when position ≤ 0 and sell when ≥ 0 (stop-and-reverse on DSS, Starc, Klinger, Vortex, Elder Ray).
- **PSAR**: Wilder SAR, AF 0.02 → max 0.2 step 0.02; exit long when low ≤ SAR, reverse short when high ≥ SAR.
- **Vortex** (21): VI+ = Σ|H − L₋₁| / ΣTR, VI− = Σ|L − H₋₁| / ΣTR; buy VI+ crossing above VI−, sell below.
- **Coppock**: WMA(10) of ROC(14) + ROC(11); buy below the bottom guide and rising, sell above the top guide and falling.
- **Elder Ray**: MA = EMA(midpoint, 13); bull = H − MA, bear = L − MA; buy when MA rising and bear < 0 and rising; sell when MA falling and bull > 0 and falling.
- **Klinger**: volume force VF from trend/dm/cm; KO = EMA(VF,34) − EMA(VF,55), signal EMA(KO,13); buy/sell on KO crossing the signal.
- **Three Bar Inside Bar**: long when close > prior close now and two bars ago with an inside prior bar (short mirrored); stop loss 0.75 % (profit target 0.75 % computed but unused); stop-and-reverse.
- **Center of Gravity** (10, signal EMA 5): COG = 100·Σ(price·weight)/Σprice; buy when COG crosses above signal below the bottom guide, sell crossing below above the top guide.
- **Ease of Movement**: midpoint move ÷ (volume/(H−L)), smoothed; buy below the bottom guide and rising, sell above the top guide and falling.
- **VIDYA2**: VIDYA α 0.2 and 0.04 (period 20, ratio = σ/MA(σ)); buy VIDYA1 crossing above VIDYA2, sell below.
- **Fisher Transform** (10, signal lag 2): buy/sell on Fisher crossing its lagged value beyond the guides.
- Formulas NOT found on the pages read: Twiggs Money Flow, RVI, SMI Ergodic, Starc Bands, Mass Index, DPO, Price Zone ("code on request"), DSS and Dynamic Momentum signal rules.

## Session-18 additions (docs.motivewave.com, read December 2026)
- **Scanner**: Elliott Wave, harmonic and study scans; study conditions with operators, a look-back in bars, all/any, and result columns. Score of a study scan: signal on the last bar Excellent, 1 bar back Very Good, 2–4 Good, 5+ Fair. Harmonic and Elliott tolerances are not published. Auto Elliott looks at a window of 250 bars.
- **Harmonic ratios** used by Veltrix are Carney's published ones: Gartley B .618, D .786 XA; Bat B .382–.5, D .886; Butterfly B .786, D 1.27; Crab D 1.618; 5-0: BC 1.618–2.24 of AB, entry at 50 % of BC.
- **Fair value gaps**: three-candle gap with four ways of counting a gap as filled (touched, half, closed through, traded through).
- **Speed Gauge**: up to four dials. **Seasonality** and **Lucas time series** exist as studies/tools.
- **Drawing components**: snap to bar highs/lows (Alt switches it off), Shift constrains to common angles, object viewer, lock and hide, custom tool groups. Ratios of the individual tools are not published.
- **Alerts**: on price, a study or a drawn component; crosses / crosses above / crosses below / touches; repeat, several per bar; sound, e-mail, message; a Trade tab places a market, limit or stop order with attached exits; expiry date and two daily time windows.
- **Trade panel**: breakout, fade, break-down/fade-up pairs, break-even with offset, if-touched orders, order presets. **Exit strategies**: one to three brackets, distances in ticks or percent, size from a risk in percent or money, break-even, a table of steps (stop, if-touched, trailing, stop-limit × limit, if-touched), attached to the entry or the last price.
- **SDK**: Java studies and strategies. Veltrix: JavaScript scripts (SCRIPT) and formulas (VFL).
