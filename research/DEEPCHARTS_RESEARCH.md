# DeepCharts / DeepDom — Research Dossier

Research date: 2026-11-28. Sources read: deepcharts.com helpcenter/deepdom/article/heatmap, changelog/deepdom-beta (May 2026), features/deepdom, features/deepchart, helpcenter index, helpcenter/deepindicators, helpcenter/indicators, article/deep-profile-values, article/big-trades. features & pricing/bundle → 404.

## 1. DeepDom (heatmap module)
| Feature | Behaviour | Data | Settings |
|---|---|---|---|
| Heatmap | Limit-order liquidity over price/time + executions; 1h history on load; relative intensity re-normalised as new large orders appear; >1000 book levels | MBP/MBO | Source type MBP/MBO; MBO filters min volume, exclude market maker |
| Volume Bubbles | Tick-by-tick plot of every execution | T | |
| Advanced Time & Sales | Dual filters, colour coding, audio alert per filter | T | |
| Big Order Highlight | Largest individual orders highlighted (2 tiers) | MBO | |
| DOM Levels | Bid/ask qty per level beside heatmap: MBP / Biggest MBO / MBP+Biggest MBO | MBP/MBO | |
| Market Structure meters | **Regime** (volatility level), **Near liquidity** sentiment, **Far liquidity** sentiment | D | no formulas published |
| Replay | Every order & liquidity tick to the second; backtester & journal | | |
| Order frequency protection | Max 6 manual orders/s | | |

## 2. DeepChart (charting)
- Footprints: Bid/Ask, Volume, Delta, combinations; Deep Trades/icebergs overlaid.
- Volume profile family: VP with VWAP/POC/merging, Volume/Delta profile, TPO (single prints, IB letters), **Swing profile** (auto on last swing), **Anchored profile** (3 clicks).
- **Deep Profile Values** (key settings): VBP period Composite/Multiples/Visible/Personalized; length Minutes/Days/Weeks/Months/Volume; input data Volume/Order/Aggregate trades/Number of trades; min/max filter; auto/manual tick grouping; POC show fixed/**developing**/extend-shifted, extend none/till interaction/till end; Value area % (70) with developing VA; **Peaks & valleys** (HVN/LVN) sensitivity; VWAP with ±1/2/3σ bands and developing VWAP; session summary (volume, delta, trades, ticks); timetable filter/split RTH-ETH.
- **Big Trades**: large aggressive orders as circles; days to load, manual (min/max) or automatic filter, size by std-dev, opacity scaling, zones by body/shadow with Reverse-only / Trend-only logic, extension bars; "Big Trades Analysis" auto thresholds by volatility (Low/Medium/Strong).
- Indicator catalog (help center): Absolute Levels, ADR target, ADX, ATR, Auction Gap Tracker, Bar POC, Big Trades, Bollinger, Chaikin AD, CCI, Confluence Identifier, **Delta % highlight, Delta bar, Delta cumulative candlestick/histogram**, DOM, **Divergence Detector**, Donchian, **Dynamic POC**, **FVG Identifier**, Gap Detector, Ichimoku, **Imbalance Rejector, Imbalance Tracker**, Important Levels, Keltner, KST, Linear regression, MACD, Market Profile (TPO), Market Statistics, Momentum, MA, Overlay symbol, PSAR, Pivots, ROC, Regression channel, RSI, **Session Imbalance**, Session marker, **Speed of Tape (+ instant)**, Std dev, Stochastic, **Stop Spotter**, SuperTrend, Swing point, T3, **Unfinished Auction**, Volume, Volume swing, **Volume/Delta sprint**, VWAP envelopes, Williams %R, Zig Zag.
- Proprietary: Deep Delta, Deep Print, Deep Profile (Swing), Deep Stats, Deep Wall, Deep V-Tracker, Deep Pattern Builder, Deep-M Effort/IVB (opening range breakout structure), Deep Zones.
- **DeepGamma**: Gamma profile, MM GEX, gamma heatmap, net option flow, gamma bands (CBOE options, 1m).
- Trading: terminal with brackets/OCO, on-chart trading, DOM trading, trade copier, replay, templates/workspaces.

## Crypto applicability
All non-MBO features reproducible. GEX features reproducible for BTC/ETH using Deribit's free options chain (OI per strike + IV) — with explicit dealer-positioning assumptions. Regime/liquidity sentiment: Veltrix defines its own transparent formulas (realised-vol percentile; distance-weighted book imbalance near vs far).
