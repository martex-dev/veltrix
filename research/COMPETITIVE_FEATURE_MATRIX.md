# Competitive Feature Matrix

_Generated 2026-12-12 from `src/registry/features.ts`._ ● = capability documented for that platform (see the per-platform research dossiers). Status is Veltrix's implementation state.

| Feature | Bookmap | Sierra Chart | Jigsaw | MotiveWave | DeepCharts | Bloomberg | Veltrix status | Description / requirements | Data | Dependencies & limitations |
|---|:-:|:-:|:-:|:-:|:-:|:-:|---|---|---|---|
| Liquidity heatmap (order-book history) | ● |  | ● | ● | ● |  | Verified | Resting L2 liquidity per price over time, sampled every 250 ms into a ring buffer (4 h at default). | L2 depth (live) | History only from connect / recordings — no free historical L2 exists; region before is shown hatched "not recorded". |
| Upper/lower cut-off (percentile, adaptive) | ● |  |  |  |  |  | Tested | Sizes above the visible-window percentile saturate. | calculated |  |
| Contrast / gamma control | ● |  |  |  |  |  | Verified | Power-curve intensity mapping. | calculated |  |
| Colour maps (Veltrix, thermal, ocean, greyscale) | ● |  |  |  |  |  | Tested | 256-entry LUTs. | calculated |  |
| Volume dots / bubbles with clustering | ● |  |  | ● | ● |  | Verified | Executed volume per pixel slice at VWAP; colour = aggressor mix; smart/price/none clustering; min size filter. | trades |  |
| Volume bars strip (buy/sell) | ● |  |  |  |  |  | Tested | Aggressor-split volume per time slice. | trades |  |
| BBO lines | ● |  |  |  |  |  | Verified | Best bid / ask traced through history. | L2 |  |
| Current order book (COB) column | ● |  |  |  | ● |  | Verified | Live resting size histogram beside the heatmap. | L2 |  |
| Time & price zoom, pan, auto-recentre, follow | ● |  |  |  |  |  | Verified | Wheel/axis zoom, drag pan, BBO re-centring with tolerance, follow live. | — |  |
| Crosshair data tooltip (resting size at cursor) | ● |  |  |  |  |  | Verified | Time, price, resting size and bucket. | L2 |  |
| Aggregated / cumulative depth view | ● |  |  |  |  |  | Verified | COB column shows the running total of resting size from the best bid/ask outward, with in-view totals and bid share. | L2 |  |
| Multibook (cross-exchange aggregated book) | ● |  |  |  |  |  | Verified | Synthetic book across Binance/Bybit/OKX. | L2 multi-venue |  |
| Large Lot Tracker (largest single order) | ● |  |  |  | ● |  | Verified | Needs MBO; an MBP heuristic is planned. | MBO | Coinbase only, via polled REST level-3 snapshots (every 20 s); Binance/Bybit/OKX publish MBP only. |
| Bid × Ask footprint |  | ● | ● | ● | ● |  | Verified | Volume at bid (sell aggressors) × at ask (buy aggressors) per price row. | trades |  |
| Delta, volume, split-profile and profile display modes |  | ● |  | ● | ● |  | Verified | Five display modes with intensity backgrounds. | trades |  |
| Bar types: time, tick, volume, range, range met, three kinds of Renko, price changes, delta, reversal |  | ● |  | ● | ● |  | Tested | Sierra-style bar construction from ticks, with its documented Renko rules (standard, flex, aligned). | trades |  |
| Price grouping (ticks per row, auto) |  | ● |  | ● |  |  | Tested | Row aggregation, automatic ≈0.01% of price. | trades |  |
| Diagonal & horizontal imbalances (ratio, min volume, zeros-as-ones) |  | ● |  | ● | ● |  | Tested | ask[p] vs bid[p−1]; bid[p] vs ask[p+1]. | calculated |  |
| Stacked imbalance zones |  | ● |  | ● | ● |  | Tested | N consecutive same-side imbalances, extended right. | calculated |  |
| Unfinished auctions |  | ● |  |  | ● |  | Tested | Both sides traded at the exact high or low tick of the bar, whatever the row grouping. | calculated |  |
| POC per bar & value area |  | ● |  | ● | ● |  | Tested | Max-volume row, 70% value area. | calculated |  |
| Naked POC lines |  | ● |  | ● | ● |  | Tested | Bar POCs not revisited, extended until touched. | calculated |  |
| Absorption / exhaustion / delta-divergence signals |  |  | ● | ● | ● |  | Tested | HEURISTIC labels from footprint structure. | estimated | Heuristics, not observations. |
| Per-bar statistics (volume, delta, delta%, CVD, max/min Δ, trades, duration) |  | ● |  | ● |  |  | Tested | Sierra "Numbers Bars Calculated Values" subset. | calculated |  |
| Trade-size filter |  | ● |  | ● | ● |  | Tested | Exclude small trades from the footprint. | trades |  |
| Historical footprint from backfilled trades |  | ● |  | ● | ● |  | Verified | REST aggTrades backfill (default 20 min) before live. | historical trades |  |
| Pullback column / historical pullback delta |  | ● |  |  | ● |  | Verified | Sierra Chart: bid × ask since the developing bar last made a new high/low; resets on each new extreme and new bar. Historical High/Low Pullback Ask/Bid Vol Diff = COT L / COT H. | trades |  |
| Sierra-style colouring methods (all 20 + delta) |  | ● |  |  |  |  | Tested | Percentage, actual-threshold, diagonal and separate bid/ask-half methods named as in Sierra Numbers Bars; formulas are documented interpretations (ui/canvas/fpColors.ts). | calculated | Sierra publishes names, not formulas; gradient steps differ. |
| Price ladder with bid/ask depth & depth bars |  | ● | ● | ● | ● |  | Verified | Live L2 ladder. | L2 |  |
| Pulling / stacking (rolling window, net of executions) |  | ● | ● |  | ● |  | Verified | Δsize per level minus traded volume. | L2 + trades | Trade/depth stream ordering is not guaranteed → compensation approximate within 100 ms. |
| Current traded at bid/ask (since price arrived) |  | ● | ● |  |  |  | Tested | Jigsaw "Current Trades". | trades |  |
| Recent traded volume (timeout) |  | ● |  |  |  |  | Tested | Sierra recent bid/ask volume. | trades |  |
| Session volume at price & delta column, VP column |  | ● | ● | ● |  |  | Tested |  | trades |  |
| Configurable columns & ladder compression |  | ● | ● | ● |  |  | Verified | 14 column types. | — |  |
| Click-to-trade (limit/stop by side), cancel at price |  | ● | ● | ● | ● |  | Verified | Routes to SIMULATED paper engine. | simulated |  |
| Depth totals, spread, OBI, net pull/stack footer |  | ● |  |  |  |  | Verified |  | calculated |  |
| Number of orders per level |  | ● |  | ● |  |  | Verified | Binance publishes no order counts; OKX does (connector planned). | order counts |  |
| Queue position estimate for working orders |  | ● | ● |  |  |  | Tested | Displayed size ahead at placement, reduced by prints at price. | simulated |  |
| Time & sales with filters (size range, side) |  | ● | ● | ● | ● | ● | Verified |  | trades |  |
| Reconstructed tape (merge fills of one taker order) |  |  | ● |  |  |  | Verified | Same ms & aggressor side → one print with VWAP, fills, levels. | reconstructed |  |
| Block / large trade highlight (auto percentile) |  |  | ● | ● | ● |  | Tested |  | trades |  |
| Pace of tape & market balance |  |  | ● | ● | ● |  | Verified | Trades/s vs distribution; buy−sell balance. | calculated |  |
| Summary tape (one row per price move) |  |  | ● |  |  |  | Verified | Bought/sold, row delta and cumulative delta per price visit, coloured by move direction. | trades | Rows by traded-price change (Jigsaw uses inside bid/ask area changes). |
| CVD (cumulative volume delta) | ● | ● | ● | ● | ● |  | Verified | Tick-level CVD; historical CVD from exchange taker-buy volume in klines. | trades / klines |  |
| Order-book imbalance (distance-weighted) | ● |  |  |  | ● |  | Verified | Half-life weighting by level distance. | L2 |  |
| Near / far liquidity sentiment |  |  |  |  | ● |  | Tested | Transparent formula: (bid−ask)/(bid+ask) near vs far. | L2 |  |
| Volatility regime meter |  |  |  |  | ● |  | Tested | Percentile of 30-min RV among rolling windows. | trades |  |
| Large trade & sweep detection | ● |  |  | ● | ● |  | Verified | Observed events from reconstructed prints. | trades |  |
| Iceberg candidates (MBP heuristic) | ● |  | ● | ● | ● |  | Tested | Executed ≫ visible at a standing level. | estimated | Heuristic; true iceberg detection needs MBO. |
| Liquidity pulled / added events | ● |  |  |  | ● |  | Tested | Large level removed without executions (observable cancellation; no intent claimed). | L2 + trades |  |
| Stop-run detection | ● |  |  |  | ● |  | Tested | HEURISTIC: a multi-level sweep extended ≥ N ticks within T seconds. | trades |  |
| Volume profile with POC / VAH / VAL | ● | ● |  | ● | ● | ● | Tested |  | trades |  |
| Delta profile |  |  |  | ● | ● |  | Tested |  | trades |  |
| HVN / LVN (peaks & valleys) |  |  |  |  | ● |  | Tested | Local extrema of smoothed profile. | calculated |  |
| TPO market profile (letters, IB, single prints, VA by time) |  | ● | ● | ● | ● |  | Verified | Letters or blocks; one session or several side by side (UTC day, US cash session, overnight). | trades or candles |  |
| VWAP by day, week, month or US session with ±1, ±2, ±3σ bands |  | ● |  | ● | ● | ● | Verified | Exact trade-weighted & bar-typical-price variants. | calculated |  |
| Anchored VWAP from a swing or an event, ±1σ/±2σ/±3σ |  | ● |  | ● | ● |  | Verified | A click snaps to the nearest swing high or low; news and US calendar flags on the chart offer “Anchor VWAP here”. | calculated | The calendar feed covers the current week; news only what the feeds still list. |
| Anchored volume profile |  |  |  |  | ● |  | Tested | Profile from any anchor time to now; flags when the anchor precedes loaded trades. | trades |  |
| Split / merged (composite) profiles |  | ● |  | ● | ● |  | Verified | One profile per N-minute period (each scaled to its own max, own POC); merged ranges are drawn as one composite. | trades |  |
| Candles / OHLC / line / area / Heikin-Ashi / close-Renko |  | ● |  | ● | ● | ● | Verified |  | klines |  |
| 142 built-in studies (averages, oscillators, volatility, trend, volume, statistics, levels, order flow) |  | ● |  | ● | ● |  | Tested | Every study not marked "repaints" is checked for look-ahead on every test run; usable as functions in VFL formulas, the scanner, back-tests and the spreadsheet. | klines |  |
| Custom studies via VFL formula language |  | ● |  | ● |  |  | Tested | Safe vectorised expression language (no eval). | calculated |  |
| Drawing tools: horizontal, trend, rectangle, Fibonacci | ● | ● |  | ● | ● |  | Verified | Persisted per panel and instrument. | — |  |
| Log scale, auto/manual price scale, follow |  | ● |  | ● |  |  | Verified |  | — |  |
| Linked crosshair & symbol across panels | ● |  |  | ● |  | ● | Verified | Colour link groups sync instrument and crosshair, also across windows and monitors; bar size too where “sync” is on. | — |  |
| Point & figure, Kagi, three-line break |  | ● |  | ● |  |  | Verified | P&F on a fixed box grid (high/low method, N-box reversal, box rounded to 1/2/2.5/5×10ⁿ); Kagi on closes with yang/yin at shoulders/waists; N-line break on closes. | klines | Built from candles: intrabar order is unknown (P&F uses each bar's high before its low only when that extends the column). |
| Harmonic patterns, Elliott counts, fair value gaps, candlestick patterns |  |  |  | ● |  |  | Verified | Zig-zag swings; eleven harmonic shapes with published Carney ratios (finished and forming), impulse counts under the three hard Elliott rules, gaps with four ways of being filled. | klines | Tolerances are Veltrix’s own: MotiveWave does not publish its. A pattern is a description, not a forecast. |
| Options chain (OMON) |  |  |  |  |  | ● | Verified | Deribit bid/ask/mark, IV, OI, volume per strike & expiry. | Deribit REST |  |
| Greeks: delta, gamma, vega, theta, rho, vanna, charm |  |  |  |  |  | ● | Tested | Black-76; finite-difference & parity verified. | calculated |  |
| Implied volatility solver |  |  |  |  |  | ● | Tested | Safeguarded Newton/bisection; rejects arbitrage-violating prices. | calculated |  |
| Volatility smile, term structure, 25Δ RR/BF, surface |  |  |  |  | ● | ● | Verified |  | calculated |  |
| IV rank / percentile (DVOL) |  |  |  |  |  | ● | Tested | 1-year Deribit DVOL history; a flat window shows — instead of dividing by zero. | Deribit DVOL |  |
| Expected move |  |  |  |  |  | ● | Tested | F·σ·√T per expiry. | calculated |  |
| Max pain (descriptive) |  |  |  |  | ● |  | Tested |  | calculated |  |
| Put/call OI & volume ratios |  |  |  |  | ● | ● | Tested |  | calculated |  |
| GEX / DEX / vanna / charm exposure by strike + gamma flip |  |  |  |  | ● |  | Verified | Three explicit dealer-positioning assumptions. | estimated | Dealer positions are not published — estimates only. |
| Options flow (live trades, premium, size/OI, block, unusual score) |  |  |  |  | ● | ● | Verified | Taker direction exchange-reported; bull/bear is an estimate. | Deribit WS | Opening/closing unknown. |
| Strategy builder & payoff/scenario analysis |  |  |  |  |  | ● | Tested | 10 templates, T+n and IV-shift scenarios, position Greeks. | calculated |  |
| Historical options chains / historical flow |  |  |  |  | ● | ● | Blocked by external limitation | No free historical chain data. | paid |  |
| Funding rate history & cumulative funding |  |  |  |  |  | ● | Verified |  | Binance REST |  |
| Open interest history |  |  |  |  |  | ● | Verified | 30 days max (exchange limit). | Binance REST |  |
| Long/short ratios (accounts, top traders), taker ratio |  |  |  |  |  |  | Verified |  | Binance REST |  |
| Perp basis |  |  |  |  |  | ● | Verified |  | Binance REST |  |
| Liquidations (per symbol & market-wide) |  |  |  |  |  |  | Tested |  | Binance WS | Exchange samples 1/s/symbol — lower bound. |
| Cross-exchange funding / OI / basis (Binance, Bybit, OKX) |  |  |  |  |  | ● | Tested | Annualised for differing intervals. | multi REST |  |
| Mark/index/funding live |  |  |  |  |  |  | Verified |  | Binance WS |  |
| Return distribution, moments, histogram vs normal |  |  |  | ● |  | ● | Tested |  | klines |  |
| VaR / CVaR (historical & parametric) |  |  |  |  |  | ● | Tested |  | calculated |  |
| Hurst exponent, autocorrelation (returns & \|returns\|) |  |  |  | ● |  |  | Tested |  | calculated |  |
| Realised vol estimators (close-close, Parkinson, Garman-Klass) |  |  |  |  |  |  | Tested |  | calculated |  |
| Correlation matrix, betas, rolling correlation, COMP |  | ● |  |  |  | ● | Tested | Inner-joined timestamps to avoid misalignment. | calculated |  |
| Data export (CSV) |  | ● |  |  |  | ● | Tested |  | — |  |
| Event-driven backtester (no look-ahead, next-open fills) |  | ● |  | ● | ● |  | Verified |  | klines |  |
| Fees, slippage, historical funding, leverage |  |  |  | ● |  |  | Tested |  | calculated |  |
| Stops/targets intrabar (stop-first conservative) |  |  |  | ● |  |  | Tested |  | calculated |  |
| Position sizing: fixed fraction, volatility target |  |  |  |  |  |  | Tested |  | calculated |  |
| Daily loss limit (risk limit) |  |  |  |  |  |  | Tested |  | calculated |  |
| Exhaustive grid optimiser with heat map |  |  |  | ● |  |  | Verified |  | calculated |  |
| Genetic optimiser (seeded) |  |  |  | ● |  |  | Tested |  | calculated |  |
| Walk-forward analysis (rolling/anchored, OOS stitching, efficiency) |  |  |  | ● |  |  | Verified |  | calculated |  |
| Monte Carlo trade bootstrap |  |  |  |  |  |  | Verified |  | calculated |  |
| Benchmark comparison, full metric set, assumption disclosure |  |  |  | ● |  |  | Verified | Sharpe, Sortino, Calmar, MDD, PF, win rate, expectancy, payoff, exposure, CVaR. | calculated |  |
| Strategy templates (5) + formula strategies |  |  |  | ● |  |  | Verified | MA cross, RSI reversion, Donchian, BB squeeze, CVD trend, VFL rules. | calculated |  |
| Saved runs / strategy versioning & comparison |  |  |  | ● |  |  | Verified |  | — |  |
| Tick-level / order-book backtesting on recordings |  |  |  | ● | ● |  | Verified | Replay engine provides deterministic event stream to build on. | recordings |  |
| Portfolio-level (multi-asset) backtests |  |  |  | ● |  |  | Verified | One strategy over weighted capital sleeves, optional periodic rebalancing, union timeline, P&L attribution excluding rebalancing transfers, sleeve-return correlation, buy-and-hold benchmark. | klines |  |
| Record live trades + order book (IndexedDB) | ● |  |  | ● | ● |  | Verified | Trades, best bid and ask, and book changes. | recorded |  |
| Deterministic replay with speed, pause, step, seek | ● |  | ● | ● | ● |  | Verified | Drives every panel on link group 4. | replay |  |
| Historical trade-window replay (REST) |  |  |  | ● |  |  | Verified | Flagged "trades only — no order-book history". | historical trades |  |
| Simulated account, positions, P&L, fees |  | ● | ● | ● | ● |  | Verified |  | simulated |  |
| Order types: market, limit, stop, stop-limit; GTC/IOC/FOK; post/reduce-only |  | ● | ● | ● |  |  | Tested |  | simulated |  |
| Fills by walking live L2 book; queue model for limits |  | ● | ● |  |  |  | Verified |  | simulated |  |
| Brackets / OCO |  | ● |  | ● | ● |  | Tested | TP/SL appear on the first (partial) fill of the entry and grow with it; reduce-only is enforced at fill time, so an exit larger than the position closes it and cancels the rest instead of flipping it. | simulated |  |
| Funding on perps at real funding times |  |  |  |  |  |  | Tested |  | simulated |  |
| Risk limits (order size, notional, daily loss, margin) |  |  | ● |  |  |  | Tested |  | simulated |  |
| Execution log & equity curve |  |  | ● |  |  |  | Verified |  | simulated |  |
| Real-money execution | ● | ● | ● | ● | ● |  | Researched | Left out by decision: Veltrix analyses and simulates. It holds no exchange keys. | exchange API keys |  |
| Command line with mnemonics (FN, SYMBOL FN) |  |  |  |  |  | ● | Verified |  | — |  |
| Command palette (Ctrl+K) with recents & favourites |  |  |  |  |  | ● | Verified |  | — |  |
| Market monitor (WEI) & heat map (IMAP) |  |  |  |  |  | ● | Verified |  | Binance REST |  |
| Screener (MOST/EQS analogue) |  |  |  |  |  | ● | Verified |  | Binance REST |  |
| News aggregator with search & topic tags (N/TOP/NSE) |  |  | ● |  |  | ● | Verified |  | public RSS (proxy) | Headlines/summaries only; needs dev/desktop proxy. |
| Instrument description (DES) |  |  |  |  |  | ● | Verified |  | Binance exchangeInfo |  |
| Alerts (price, formula, order-flow, funding) + log, sound, desktop notifications | ● |  | ● | ● |  | ● | Tested |  | live |  |
| Economic calendar with reminders (ECO) |  |  | ● |  |  | ● | Verified | This week’s releases with impact, forecast and previous value; reminders five minutes before, one minute before and at release; option expiries. | public weekly export (proxy) | Schedule only: the source does not contain the results. Current week. |
| Bloomberg proprietary news, research, chat, fundamentals |  |  |  |  |  | ● | Blocked by external limitation | Licensed content. | licensed |  |
| Split/tab docking layout with drag-and-drop | ● | ● |  | ● |  | ● | Tested | Drag tabs onto edges (split) or centre (tab). | — |  |
| Resizable panels |  | ● |  | ● |  | ● | Verified |  | — |  |
| Multiple named workspaces + 5 presets, persistence & restore |  | ● |  | ● |  | ● | Verified | localStorage persistence. | — |  |
| Link groups (symbol & crosshair sync) | ● |  |  | ● |  | ● | Verified |  | — |  |
| Pop-out window for multi-monitor | ● | ● |  | ● |  | ● | Verified | Opens the panel standalone in a new window (native window in the desktop app). | — |  |
| Workspace import/export (JSON) |  |  |  | ● |  |  | Tested | Import validates the file, gives panels and layout nodes fresh ids (no clash with the workspace it came from) and drops tabs that reference missing panels. | — |  |
| Data provenance registry & diagnostics (DIAG) |  |  |  |  |  |  | Verified | Every stream labelled live/historical/reconstructed/calculated/estimated/simulated/replay/unavailable. | — |  |
| Binance depth sync with sequence-gap detection & resync |  |  |  |  |  |  | Verified | Documented snapshot+diff procedure (spot & futures variants). | L2 |  |
| Reconnecting WebSockets with back-off, fail-over hosts, stale watchdog |  |  |  |  |  |  | Tested |  | — |  |
| REST rate limiting & retry (429/418) |  |  |  |  |  |  | Tested |  | — |  |
| Bybit / OKX streaming connectors (trades, books) | ● |  |  |  |  |  | Verified | Bybit orderbook.200 + publicTrade + tickers + liquidations; OKX books (with order counts) + trades + mark/funding; sequence-gap detection with resubscribe. | WS |  |
| Coinbase L2 + matches stream; L3 snapshot polling | ● |  |  |  | ● |  | Verified | Top-50 L2 + matches (maker side inverted to aggressor); every resting order via polled REST level-3 snapshot. | L2 + L3 snapshots | L3 WebSocket requires auth; snapshots are polled (orders between polls not observed). |
| Generic feed interface & multi-venue instrument registry | ● |  |  |  |  |  | Tested | Venue-agnostic sessions: BINANCE, BINANCEF, BYBIT, OKX, COINBASE, AGG ids; sizes normalised to base units. | — |  |
| Venue liquidity share (Multibook) | ● |  |  |  |  |  | Verified | Resting size per venue within the distance from mid that every venue publishes (at most ±0.5%). | L2 multi-venue |  |
| Venue-tagged multi-venue tape | ● |  |  |  |  |  | Verified | Prints from different venues are never merged. | trades |  |
| Tick strategies: stacked-imbalance, absorption fade, sweep+OBI |  |  |  | ● | ● |  | Tested | Strategies on closed footprint bars and live flow events with decision latency. | recordings / historical trades |  |
| Large known-order consumption (order-level, Coinbase) | ● |  |  |  | ● |  | Tested | Public match maker ids joined to the level-3 snapshot: reports how much of a specific large resting order has executed. | L3 snapshot + matches | Only orders present in the last snapshot are known; needs MBO polling on. |
| Tick-backtest parameter sweep (grid heat map) |  |  |  | ● |  |  | Tested | Deterministic re-runs over the same events. | recordings / historical trades |  |
| Optimiser & walk-forward in a Web Worker |  |  |  |  |  |  | Verified | UI stays responsive during optimisation. | — |  |
| Desktop shell (Electron) with local server, news proxy, native pop-out windows | ● | ● |  | ● |  | ● | Verified | Serves dist on 127.0.0.1, allow-listed RSS proxy, external links in system browser. | — | No installer/packaging yet; each window runs its own data sessions. |
| Snapshot column / Quotes Delta (change since the inside last moved) | ● |  | ● |  |  |  | Verified | Delta mode nets out executions (Jigsaw Delta); raw mode = displayed size change; filter by minimum change. | L2 + trades |  |
| Power meters: Trades, Depth, Snapshot |  |  | ● | ● |  |  | Verified | Jigsaw rules: adds to bids + pulls from offers = bullish; pulls from bids + adds to offers = bearish; N levels; reset button. | L2 + trades |  |
| LTQ (last traded quantity) column |  | ● | ● |  |  |  | Verified | Accumulates consecutive prints at a price; coloured by aggressor. | trades |  |
| Trades-per-price column (Bookmap STC) | ● |  |  |  |  |  | Tested |  | trades |  |
| Clear Trades Timer & clear current trades (all / above / below) |  |  | ● |  |  |  | Tested | A price returning within the timer keeps its count (default 2500 ms). | trades |  |
| COT High / COT Low, Δ trades, volume per second stats |  | ● |  |  | ● |  | Tested | DeepCharts Deep Stats values alongside the Sierra-style rows. | trades |  |
| Delta POC per bar |  |  |  |  | ● |  | Tested | Row with the largest \|ask − bid\| (dashed outline). | trades |  |
| Volume clusters |  |  |  |  | ● |  | Verified | Rows whose volume reaches a threshold are marked. | trades |  |
| Imbalance zones: fresh vs triggered (Imbalance Tracker) |  |  |  |  | ● |  | Tested | Zones extend until a later bar trades through them, then turn dashed and stop. | trades |  |
| Unfinished-auction extension lines |  | ● |  |  | ● |  | Tested | Extended until price trades beyond the unfinished high/low. | trades |  |
| Iceberg refill heuristic (Bookmap Resistance-style) | ● |  |  | ● |  |  | Tested | Size increases at a passive level within N ms of executions, repeated K times. | L2 + trades | Market-maker re-quoting produces the same pattern; heuristic. |
| Passive limit entries in tick backtests (queue model, timeout) |  |  | ● | ● |  |  | Tested | Post-only at the touch ± offset; unfilled entries cancelled after a timeout. | recordings / historical trades |  |
| Performance benchmark suite |  |  |  |  |  |  | Tested | Ingest ≈63k events/s; 500k-trade footprint rebuild ≈20 ms; heatmap sample ≈30 µs/column (dev machine). | — |  |
| Cross-window session sharing (one connection per instrument for all windows) | ● | ● |  | ● |  | ● | Verified | Pop-outs reuse the main window's SessionManager, paper account and provenance registry via window.opener; unmount on close releases refs; reload/fallback when the main window reloads or closes. Verified in Electron over CDP. | — |  |
| Portable desktop build (no installer) | ● | ● |  | ● |  | ● | Verified | Copies the installed Electron runtime + built app; no extra dependencies or downloads. Unsigned; no MSI/DMG, icon or auto-update. | — | Not code-signed; SmartScreen/Gatekeeper warn on first launch. |
| Spot Multibook with explicit USDT→USD conversion | ● |  |  |  |  |  | Verified | Binance spot (USDT, × Coinbase USDT-USD mid, 15 s poll) + Coinbase spot (USD); USDT leg re-bucketed when the rate changes; residual basis shown in bps. | L2 multi-venue | Coinbase level2_batch is top-50 only; venues' implied rate differs from the quoted one by ~1 bp, so the composite may cross. |
| Dynamic POC with ±% envelopes |  |  |  |  | ● |  | Tested | POC of the last N bars with ±0.10/0.25/0.50 % envelopes. | trades |  |
| Divergence Detector (volume / delta at zig-zag swing breaks) |  |  |  | ● | ● |  | Tested | Price breaks the previous confirmed zig-zag swing while the breaking bar's volume and/or delta is weaker than the swing bar's; swings used only after confirmation (no look-ahead). | trades | Heuristic; DeepCharts' exact rules are not published. |
| Stop Spotter (threshold rule set) |  |  |  |  | ● |  | Tested | All enabled rules must pass: \|Δ\|/vol, min volume, volume increase vs previous bar, body ticks, consecutive imbalances; body must agree with delta. | trades | Heuristic. |
| Imbalance Rejector |  |  |  |  | ● |  | Tested | Diagonal imbalance against the move within N rows of a lookback-bar high/low → reversal marker. | trades | Heuristic. |
| Tick-backtest walk-forward (rolling / anchored) on recordings & historical trades |  |  |  | ● |  |  | Verified | IS grid on the first two parameters, best by return, tested on the next segment; every run replays from the first event and trades only inside its window. | recordings / historical trades |  |
| Multi-recording batch runs |  |  | ● | ● |  |  | Tested | One configuration over every recording of the instrument; per-recording rows, compounded total, failures isolated. | recordings |  |
| Tick backtests in a Web Worker (run, sweep, walk-forward, batch) with stop |  |  |  |  |  |  | Verified | The worker loads and caches the events itself (IndexedDB / REST), so only requests and results cross threads; main-thread fallback. | recordings / historical trades |  |
| End-to-end smoke suite on the real desktop app |  |  |  |  |  |  | Verified | Electron over CDP with a throw-away profile, 10 checks: boot, live data, every preset renders, pop-out sharing, paper fill, news proxy, command line (MB ETH), replay download + rewind determinism, no uncaught exceptions. | live public data |  |
| DOM Power (bid vs ask resting size history) |  |  |  | ● |  |  | Verified | Total bid and ask size within ±x% of mid per recorded book column (asks up, bids down) with the bid − ask delta line; history since the session connected. | L2 |  |
| TPO poor high / poor low and initial-balance extensions |  | ● |  |  |  |  | Verified | Extreme rows with ≥ 2 TPOs are marked poor; IB extension levels at 50/100/150/200 % of the IB range. | trades |  |
| Volume-by-price calculation types (total / bid / ask / delta) and mean ± σ bands |  | ● |  |  |  |  | Tested | Sierra VbP volume bar calculation methods and the volume-weighted mean price with ±1σ/±2σ bands. | trades |  |
| Peaks & valleys with sensitivity |  | ● |  |  |  |  | Tested | Sierra VbP peaks/valleys: a row ≥ (≤) every row within ±N rows; 0 keeps the smoothed HVN/LVN. | trades |  |
| Swing (zig-zag) profiles |  | ● |  |  | ● |  | Verified | Profile from the last confirmed zig-zag swing high/low to now (Sierra VbP "Based on Zig Zag", DeepCharts Deep Swing Profile). | trades |  |
| Volume-based profile periods (specified volume per profile) |  | ● |  |  |  |  | Tested | One profile per N base units traded; the last one still filling. | trades |  |
| Developing POC / value area |  | ● |  |  |  |  | Verified | POC/VAH/VAL of all volume since the UTC day start as of each bar, drawn as step lines. | trades |  |
| Big Trades (aggregation window, size tiers) | ● |  |  | ● |  |  | Verified | Same price + same aggressor merged within the window; smallest tier filters; circle size by tier; at most 500 drawn (as MotiveWave). | trades |  |
| Depth history: max or last quantity per column | ● | ● |  |  |  |  | Tested | Sierra Market Depth Historical Graph option: show the last sampled size per pixel column instead of the maximum. | L2 |  |
| MotiveWave indicator strategies (10) |  |  |  | ● |  |  | Tested | PSAR, Vortex, Coppock, Elder Ray, Klinger, Center of Gravity, Ease of Movement, VIDYA, Fisher Transform, Three-bar inside bar — rules from docs.motivewave.com; zero line where the docs give no guide levels. | klines |  |
| Vortex, Coppock, Elder Ray, Klinger, Center of Gravity, Ease of Movement, VIDYA, Fisher studies |  |  |  | ● |  |  | Tested | Causal implementations used by the MotiveWave strategies. | klines |  |
| Jump by number of trades, skip empty periods, 1k×/4k× speed |  | ● |  |  |  |  | Tested | Sierra Chart Replay controls: jump N trades, skip gaps ≥ 65 s while playing or stepping. | recordings / historical trades |  |
| Zip distribution of the portable build |  |  |  |  |  |  | Verified | release/Veltrix-<version>-<os>-<arch>.zip via the OS tar (Windows System32 tar.exe; .tar.gz elsewhere). | — |  |
| Absorption indicator (Bookmap) | ● |  |  |  |  |  | Verified | Volume at one price and side within the window ≥ size; automatic size = σ-multiplier × σ of window volumes over the last 5 min; markers in passive-side colours. | trades |  |
| Sweeps indicator (Bookmap) | ● |  |  |  |  |  | Verified | Volume across all prices of one side within the window ≥ size on ≥ N distinct levels; marker spans the swept range with VWAP volume label. | trades |  |
| Liquidity Tracker (Bookmap) | ● |  |  |  |  |  | Verified | LT = Σ size·2^(−distance/half-life) per side from the touch (published formula), money-units and per-level-average options, imbalance line; history since connect from the recorded book. | L2 | Order-size filter needs MBO (not available on crypto MBP feeds). |
| Stops & Icebergs accumulation sub-chart (Bookmap) | ● |  |  |  |  |  | Tested | Stop-run and iceberg event volumes accumulated as SUM / EXPONENTIAL / RESET / SLIDING / SAME_SIDE_SUM. | L2 + trades | Events are heuristics on MBP data (Bookmap uses MBO). |
| Drawing tools: parallel channel, Fibonacci extension, Gann fan, text notes |  | ● |  | ● |  |  | Verified | Channel width fitted to the highs/lows between its points; Fib extension 1–2.618 of A→B; Gann fan 8×1…1×8 from the 1×1 drag; notes anchored at time/price. | klines |  |
| Portfolio strategy parameters and optimisation |  |  |  | ● |  |  | Verified | 5 × 5 grid of the first two parameters on the whole portfolio, ranked by portfolio Sharpe, click a row to run it; in-sample warning shown. | klines |  |
| Big Trades on the candle chart and footprint |  |  |  | ● |  |  | Verified | Same merging/tiers as the heatmap mode, from the trades loaded in the session. | trades |  |
| App window / taskbar icon |  |  |  |  |  |  | Implemented | Rasterised from the favicon design without image libraries; the .exe file icon is unchanged (needs rcedit). | — |  |
| Liquidity Marker (Bookmap): size changes within 5 s | ● |  |  |  |  |  | Verified | Rows whose resting size changed ≥ threshold within 5 s (added cyan / removed amber), once per change, top N within the visible prices, filtered near the BBO. | L2 |  |
| Max Liquidity Levels (Bookmap) | ● |  |  |  |  |  | Tested | The N largest resting levels highlighted at the right edge. | L2 |  |
| Outside Liquidity (Bookmap) | ● |  |  |  |  |  | Verified | Resting ask size above and bid size below the visible range at the left and right edges, with their difference; "no book recorded" where the left edge predates recording. | L2 | Within the recorded ±3 % band. |
| Drawing editing: select, move, delete |  | ● |  | ● |  |  | Verified | Hit-testing against the last frame; moves are committed on release; Delete removes the selected drawing and its alert. | klines |  |
| Alerts on drawn lines (horizontal, trend ray) | ● | ● |  | ● |  |  | Verified | Price crossing evaluated against the line value at each trade time; follows the line when moved, removed with it; created in the main window only. | live |  |
| Burst alerts with message templates (Bookmap) | ● |  |  |  |  |  | Tested | Absorption / sweep / iceberg / stop volume ≥ V within T; templates with ${type} ${symbol} ${exchange} ${sym} ${side} ${size} ${price} ${time} ${N} and ${multi}. | trades / flow events | Iceberg/stop bursts use MBP heuristics; ${multi} aggregation not used (one alert per burst). |
| Accessibility: keyboard tabs, radio groups, named regions, live alerts |  |  |  |  |  |  | Verified | Workspace and panel tabs are ARIA tabs reachable by keyboard; segmented controls are radio groups; each panel is a named region; toasts are a polite live region; drawing tools have names and pressed state; reduced-motion respected. | — | Canvas contents (heatmap, footprint, charts) are not described to screen readers. |
| Trade Impact (Bookmap) on order-level data | ● |  |  |  |  |  | Verified | All fills of one taker order form a tape, classed by the maker orders hit: fragmented / concentrated / large order survived / consumed (large = level-3 snapshot size ≥ max(p99, 10× median)). OBSERVED from public taker/maker order ids. | trades + L3 (Coinbase) | Coinbase only (the only free venue with order ids); large-order classes need DOM › MBO polling; orders placed after the last snapshot are unknown. |
| DOM Pro split profile VPS / VPB / VPD with range reset | ● |  |  |  |  |  | Verified | Sold / bought / delta per price since the last reset; resets when the price range since the reset exceeds N ticks (0 = session). | trades |  |
| Depth highlight ≥ % of average visible depth | ● |  |  |  |  |  | Verified | In addition to the absolute "hl≥" size. | L2 |  |
| Position in queue (PIQ) for simulated limit orders | ● |  | ● |  |  |  | Tested | Displayed size still ahead of each simulated limit order (paper-engine MBP queue model). | L2 + trades | MBP: cancellations ahead are not visible. |
| Drawing endpoint handles, colours, channel-edge alerts |  | ● |  | ● |  |  | Verified | Reshape by dragging either endpoint; six colours; a channel alert watches both edges (width frozen when the alert is created, refitted when reshaped). | klines |  |
| Accessible data tables for canvas panels |  |  |  |  |  |  | Verified | Real HTML tables with captions and header cells (ladder ±20 ticks, profile rows with POC marked, latest footprint bar, last 30 chart bars with every study value, recorded book every 10 s with depth within ±0.25 %), refreshed every 1–2 s; canvases carry a role and label. | — |  |
| Soak test (resource use over time) |  |  |  |  |  |  | Verified | Samples JS heap, DOM nodes, listeners, main-thread busy fraction and session sizes every 30 s over CDP; CSV + heap-growth slope. | — |  |
| Theo (breakeven) price of the simulated position | ● |  |  |  |  |  | Tested | Exit price at which the overall P&L on the symbol (realized − fees − funding + open position − taker exit fee) is zero. | paper |  |
| Click offset and single-click move (simulated orders) | ● |  |  |  |  |  | Verified | Limit orders N ticks further from the market than the clicked price; with single-click move a new click replaces the working order of the same side and type (cancel + new, queue position lost). | paper |  |
| Trading Statistics (Bookmap): flat-to-flat positions, MAE/MFE, post-trade excursions | ● |  |  |  |  |  | Verified | Global P&L, fees, wins/losses/scratches, longs/shorts, orders cancelled; per position: held time, average in/out, max size, fills, P&L, MAE/MFE while open and over N s after exit; CSV export. Excursions are shown only when the loaded trades cover the whole interval. | paper + trades |  |
| MBO Lens (Bookmap Tradermap Pro): order-level filters and transforms | ● |  |  |  |  |  | Verified | Size-range and order-age filters, then orders / size / average order size per price, cancelled book (orders that vanished unfilled between level-3 snapshots), distribution of orders by size. | L3 snapshots (Coinbase) | Coinbase only; cancellations are known at snapshot resolution (20 s); no streaming MBO without authentication. |
| Order automation (Bookmap Execution Pro): breakeven, trailing stop, cancel all on flat, resize on scale-out, cancel rest after partial fill | ● |  |  |  |  |  | Verified | Evaluated on every trade / fill. Protective stops move to entry ± M ticks after N ticks in favour, or trail N ticks behind the best price; stops only ever tighten; consecutive moves are merged into one log line. Exit orders shrink to the open position when it is scaled out; a resting entry that fills partially can have its rest cancelled. Settings persist with the account. | simulated | Payup (chasing a limit) and VWAP orders not implemented — they would send orders on the user’s behalf with fill behaviour the simulator can only guess. |
| Large Trades Alert (Bookmap): whole tapes or individual trades ≥ size | ● |  | ● |  |  |  | Verified | Tape = all fills of one aggressive order: by taker order id on Coinbase (observed); elsewhere fills with the same side and matching timestamp (reconstructed, labelled). Option to alert on individual trade events instead. | trades / L3 ids |  |
| Render cost per panel (Sierra-style performance statistics) |  | ● |  |  |  |  | Verified | Every canvas draw is timed and attributed to its panel; Data Diagnostics shows draws/s and ms/s per panel; scripts/render-cost.mjs measures each workspace in the desktop app with live data. Found the heatmap image rebuild as the dominant cost (329 → 108 ms/s after the fix). | calculated |  |
| Keeps working while covered or minimised |  |  |  |  |  |  | Verified | Feeds, composite books, alerts, reconnects and paper orders keep full speed while the window is hidden; only drawing stops. Browsers slow hidden pages to one timer tick a second, then one a minute. | — |  |
| Exchange request limits handled |  |  |  |  |  |  | Tested | After "too many requests" every request to that host waits; a trade backfill that is cut off keeps the part that joins the live trades, and Data Diagnostics states the minutes really covered. | — |  |
| Orders, positions and alerts stay live without a panel |  |  |  |  |  |  | Verified | Instruments with an open simulated position, a working order or an alert stay connected when no panel shows them; before, they went silent 30 s after the last panel closed. | live |  |
| 29 further drawing tools |  | ● |  | ● |  |  | Verified | Pitchforks, Fibonacci fans, arcs, time zones and spirals, Gann boxes, Elliott and pattern labels, regression channel, ruler, trade plan, range profile and more. | klines |  |
| Snapping, common angles, object list, lock, width and dash for drawings |  | ● |  | ● |  |  | Verified | Points snap to bar highs and lows (Alt switches it off), Shift holds common angles. | klines |  |
| Trade plan drawing that becomes an order |  |  |  | ● |  |  | Verified | Entry, stop and target with risk and reward; places the simulated order with its exits. | simulated |  |
| Range volume profile drawing |  | ● |  | ● | ● |  | Verified | Volume by price of the bars between two points. | klines | From candles: volume spread over each bar’s range. |
| Scroll-back through all history |  | ● |  | ● |  |  | Verified | Older bars load as you reach the left edge. | klines |  |
| Comparison instrument on the chart |  |  |  | ● |  | ● | Implemented | A second instrument as a line on its own scale. | klines |  |
| Important levels: prior day, week and month, initial balance, swings |  | ● |  | ● | ● |  | Tested | High, low, open, close, middle, VWAP, POC, value area and peaks of the last complete period; initial balance with extensions. | klines | Volume levels come from candles and are approximate. |
| Confluence zones |  |  |  |  | ● |  | Tested | Places where several levels lie close together, the fullest first. | klines | Arithmetic is Veltrix’s: DeepCharts does not publish its. |
| Price gap detector |  |  |  |  | ● |  | Tested | Open against the previous close, until price trades back. | klines |  |
| Market scanner over many markets and bar sizes |  |  |  | ● |  | ● | Verified | Study conditions in VFL with a look-back, harmonic patterns or Elliott counts; MotiveWave’s documented score; repeats on a timer and can alert. | klines |  |
| Historical price table (HP) |  |  |  |  |  | ● | Verified | Open, high, low, close, volume and delta with CSV export. | klines |  |
| Seasonality (SEAG) |  |  |  | ● |  | ● | Verified | Returns by month, weekday and hour and the average path through the year, with sample sizes and t-statistics. | klines |  |
| Rates monitor (BTMM) |  |  |  |  |  | ● | Verified | Dated-futures basis curve and annualised funding across exchanges. | REST |  |
| Exchange volumes, cross rates, market movers (EMI, FXC, MOV) |  |  |  |  |  | ● | Verified | Volume per exchange, a matrix of cross rates, contributions to the market move. | REST |  |
| Save any panel as a picture or table (GRAB) | ● |  |  |  |  | ● | Verified | Numbers leave as numbers; text that a spreadsheet would run as a formula is neutralised. | — |  |
| Spreadsheet with live market formulas |  | ● |  |  |  | ● | Verified | BDP (current values), BDH/HIST (history), VFL (study values), DVOL, simulated position and account, about 50 ordinary functions; copy, paste, fill, undo, formats, templates, CSV. | live + REST | One sheet of 200 × 26 cells per panel; 24-hour figures are polled every 15 s, bars every minute. |
| Scripts in JavaScript (Bookmap API, ACSIL, SDK equivalent) | ● | ● |  | ● |  |  | Verified | Handlers for trades, book, bars and timers; arrays of recent trades (ticks), bar deltas and book levels; alert(); lines over price or in panes, marks, parameters, log, simulated orders (off by default); runs in a worker without network; endless loops are ended. Lines also appear on charts and heatmaps. | live | JavaScript only; book updates ten times a second, 20 levels. |
| Trading from the chart, heatmap and ladder | ● | ● | ● | ● |  |  | Verified | Buttons, right-click orders at a price, order lines that can be dragged, break-even, reverse, flatten. | simulated |  |
| Exit strategies: up to three steps, ticks or percent, size from risk |  | ● |  | ● |  |  | Verified | Applied as the entry fills or attached to an open position; targets, stops, trailing, break-even, stop moves when a target fills. | simulated |  |
| If-touched, trailing, step-trailing and chasing orders, expiry, OCO entry pairs |  | ● |  | ● |  |  | Tested | Breakout and fade pairs; a limit that follows price; day and hour expiry. | simulated |  |
| Trade journal: dashboard, drill-down, calendar, playbook, what-if rules | ● |  | ● |  |  |  | Verified | Flat-to-flat trades of the simulated account or an imported fills file; notes with hashtags as filters; rules replayed over past trades. | simulated / imported |  |
| Day overview |  |  | ● |  |  |  | Verified | The day’s result, open positions and what their stops risk, room to the daily limit, releases and headlines. | simulated |  |
| Alerts that place simulated orders, speak, and keep hours | ● |  |  | ● |  |  | Verified | Buy, sell or close on the simulated account when a rule fires; read aloud; active hours and an end date. | live |  |
| Speed gauges |  |  | ● | ● |  |  | Verified | Up to four dials: ticks, volume, delta, price change, spread or book imbalance per N seconds. | live | Full scale is the 99th percentile of the last minutes. |
| Market statistics by trade size |  |  |  |  | ● |  | Verified | Volume and aggressor per size class, cumulative delta per class, speed of tape, distribution of bar values. | trades |  |
| 62 per-bar statistics (Sierra Calculated Values, Deep Stats) |  | ● |  |  | ● |  | Tested | Chosen and ordered by the user; formulas from Sierra’s documentation. | trades |  |
| Auction gaps, volume swings, two-sided delta, delta % highlight |  |  |  |  | ● |  | Tested | DeepCharts Auction Gap Tracker, Volume Swing and Deep Delta markers. | trades | Thresholds of the swing marks are Veltrix’s. |
| Anchored VWAPs on the heatmap | ● |  |  |  |  |  | Verified | Several anchors with bands, renamed and moved at will. | trades |  |
| Correlation tracker: second instrument over the heatmap | ● |  |  |  |  |  | Verified | Its mid price on its own scale, with the correlation of changes. | L2 |  |
| Events list of a dragged box | ● |  |  |  |  |  | Verified | Every trade and change of resting size inside the box. | L2 + trades | Book changes are net per sample (a few hundred ms). |
| Absolute and lower cut-off, smoothing, depth limit, aggregated depth | ● |  |  |  |  |  | Tested |  | L2 |  |
| Option calculator (OVME) |  |  |  |  |  | ● | Verified | Price, Greeks, implied volatility, probabilities and a profit grid of one option. | Deribit |  |
| Volatility cone and distribution implied by option prices |  |  |  |  |  | ● | Verified | Realised volatility by horizon against implied; probabilities from a smoothed smile. | Deribit + klines | Implied probabilities are risk-neutral, not forecasts. |
| Pairs: hedge ratio, cointegration, spread back-test |  |  |  |  |  | ● | Verified | Engle-Granger test, z-score, half-life, costs on both legs. | klines |  |
| Volatility forecast (GARCH) |  |  |  |  |  | ● | Verified | Fitted by maximum likelihood, simulated price range, scored out of sample against simpler forecasts. | klines |  |
| Portfolio weights |  |  |  |  |  | ● | Verified | Minimum variance, risk parity, best Sharpe, frontier, common factors, walk-forward test. | klines |  |
| Event studies |  |  |  |  |  | ● | Verified | What price did after each time a formula was true, against all bars, with confidence bands. | klines |  |
| Semantic zoom: macro, structure, micro |  | ● |  |  | ● |  | Verified | Candles and bubbles, then histograms, then numbers; cross-faded while zooming. | trades |  |
| Location context behind the bars: session profile, VWAP bands, key levels, liquidity | ● | ● |  |  |  |  | Verified |  | 1-minute candles + L2 | Profile and VWAP come from one-minute candles, so they are approximate. |
| Order book on the price axis with one-click SIM orders and 1×–10× row grouping |  | ● | ● |  |  |  | Verified | Bids, price, asks and volume of the last 60 s on the chart’s own scale. | L2 + trades |  |
| Walls: the largest resting orders labelled with size and age | ● |  |  |  |  |  | Verified |  | L2 | Age counts from the recording, not from when the order was placed. |
| Logarithmic colours with a size scale, decluttered event marks, hover read-out | ● |  |  |  |  |  | Verified |  | L2 |  |
| Flow Desk: location → aggression → execution, price highlighted across all panels | ● | ● | ● |  |  |  | Verified |  |  |  |
| Tick chart: every trade against the best bid and ask |  | ● | ● | ● |  |  | Verified | Each trade a dot sized by volume; trades outside the quote stand out. Time or trade-by-trade axis. | trades + best quotes | Quotes exist only from the moment the app connected or from a recording. |
| Chart profiles by visible range, UTC day, RTH, ETH, week or several days, with naked POCs |  | ● |  | ● | ● |  | Verified | POC, value area, high- and low-volume nodes per session; POCs extended until price returns. | candles | Volume of each candle is spread over its range: an estimate. RTH is 09:30–16:00 New York, without US holidays. |
| Order buttons on the ladder: market, breakeven, flatten, reverse, cancel, OCO bracket |  | ● | ● | ● |  |  | Verified |  | simulated | Simulated account only. |
| Balance of resting bids and asks over the top N levels | ● | ● |  |  |  |  | Verified |  | L2 |  |
| CVD divergences with alerts |  | ● |  | ● | ● |  | Verified | Price makes a higher high while CVD makes a lower one, and the reverse at lows. | trades | Confirmed a few bars after the swing, never earlier. |
| Trades above the ask or below the bid |  | ● | ● |  |  |  | Verified | Coloured by where they traded against the quote; filter for outside only. | trades + best quotes |  |
| Candles over the heatmap | ● | ● |  |  |  |  | Verified |  | trades + L2 |  |
| Windows installer with desktop icon and automatic updates | ● | ● | ● | ● |  |  | Verified | Updates are downloaded in the background and installed when the app closes. | — | Windows only; not code-signed. |
| Six more live venues: Kraken, Bitstamp, Bitfinex, Upbit spot; Hyperliquid, Bitget perpetuals | ● |  |  |  |  |  | Verified | Full order books and trades on every order-flow panel. Kraken books are checked against the exchange CRC32 checksum, Bitget against its sequence chain; Bitfinex and Hyperliquid carry order counts per level. | L2 + trades | Bitstamp 100, Upbit 15, Hyperliquid 20 levels (levels 6-20 refreshed every 10-15 s); Hyperliquid has no trade backfill. |
| Spot Multibook over five USD books, Multibook with Bitget | ● |  |  |  |  |  | Verified | Binance (USDT converted to USD), Coinbase, Kraken, Bitstamp, Bitfinex summed into one spot book; Bitget joins the USDT perpetual Multibook. | calculated |  |
| Venue Lens: one asset on eleven venues in USD (XVEN) | ● |  |  |  |  | ● | Verified | Premium of each venue against the spot composite, spread, depth within 0.5 %, taker flow and delta, spot against perpetual delta, perpetual basis, Coinbase and Korea premiums, and which venue moves first (lead/lag by cross-correlation). | calculated from live books and trades | Counts from when the panel opens; Upbit converted at the ECB daily USD-KRW fix. |
| Coinbase and Korea premium history |  |  |  |  |  | ● | Verified | Hourly Coinbase premium (USDT converted), Korea premium against the ECB fix and against Upbit KRW-USDT, and the USDT premium in Korea. | Coinbase, Binance, Upbit candles + ECB |  |
| Funding, open interest and basis on nine venues |  |  |  |  |  | ● | Verified | Binance, Bybit, OKX, Bitget, Gate, Hyperliquid, dYdX, Deribit, Bitfinex: annualised funding, OI share, OI-weighted funding. | REST |  |
| Liquidations from Binance, OKX and Bitfinex in one feed | ● |  |  |  |  |  | Verified | Every contract on the three venues, with longs and shorts liquidated per venue. | WebSocket | Binance samples one per symbol per second (a lower bound); Bybit per instrument only. |
| Market Context (CTX): sentiment, stablecoins, Bitcoin network, macro |  |  |  |  |  | ● | Verified | Fear & Greed, market cap and dominance, stablecoin supply against a week and a month ago, fees and hashrate, S&P 500, Nasdaq 100, dollar index, gold, 10-year yield, VIX and IBIT with 30- and 90-day correlation to BTC, US Treasury curve against a month and a year ago. | alternative.me, CoinGecko, DefiLlama, mempool.space, Yahoo (unofficial), US Treasury | Macro quotes come from an unofficial endpoint and may stop; daily closes only. |
| Local data relay for public sources without CORS |  |  |  |  |  |  | Tested | Only the listed hosts and paths, GET only, no path traversal; the same code in the dev server and the desktop app. | — |  |

## Coverage by reference platform (features tracked in the registry)

| Platform | Tracked | Implemented+ | Blocked |
|---|---|---|---|
| Bookmap | 83 | 82 | 0 |
| Sierra Chart | 91 | 90 | 0 |
| Jigsaw | 46 | 45 | 0 |
| MotiveWave | 107 | 106 | 0 |
| DeepCharts | 77 | 75 | 1 |
| Bloomberg | 58 | 56 | 2 |

_The registry tracks the capabilities identified so far; see RESEARCH_GAPS.md for areas not yet researched._
