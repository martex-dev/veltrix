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

## Session-4 additions (articles read 2026-11-29: deep-print, deep-stats, imbalance-tracker, imbalance-rejector, stop-spotter, speed-of-tape, dynamic-poc, divergence-detector, unfinished-auction)
- **Deep Print**: types Volume / Ask-Bid split / Delta / Delta+Total; Profile or Box mode; input Volume / Aggregate / Order-book / Num trades; grouping fixed or based on open/close; colour calculation Volume / Delta / Imbalance / Dominant volume / Dominant delta; Volume POC, **Delta POC** (min delta), value area, **single prints** (min value, only at high/low), ratio text, **volume clusters** (min volume), pullback; up to 4 columns.
- **Deep Stats**: Tot/Bid/Ask volume, delta, max/min delta, **trades total & ΔNT (ask trades − bid trades)**, delta HL ticks, delta %, CVD, **Vol/s**, **COT H** (cumulative delta since the bar last made a low), **COT L** (since it last made a high), COT Bar, duration, high/low ratios, effort (volume or delta per bar width); std-dev colouring, thresholds.
- **Imbalance Tracker**: consecutive-imbalance zones drawn as **fresh** (untouched) or **triggered** (touched/crossed, option "trigger only on touch"), extension bars, alerts.
- **Imbalance Rejector**: diagonal imbalance at the extreme of a swing bar (bearish highs / bullish lows) → reversal marker; lookback for swing definition.
- **Stop Spotter**: threshold rules (delta %, volume, volume increase, body ticks, horizontal delta, imbalance %, consecutive imbalances; computed at close or N s before close).
- **Speed of Tape**: activity per N-second window as candles, std-dev filter.
- **Dynamic POC**: POC of last N minutes/bars with ±% envelopes (0.10/0.25/0.50 %).
- **Divergence Detector**: volume / delta / both divergence at zig-zag swing breaks; evaluated on tick, N s before close, or close.
- **Unfinished Auction**: high with bid volume or low with ask volume → rectangle + **extension lines** (reset daily, stop at next touch).

## Session-7 additions (deepcharts.com feature pages, marketing copy only, read 2026-11-29)
- Profiles listed: Volume Profile (POC, merging), Volume/Delta Profile (delta outliers on the volume profile), Delta Profile, TPO (single prints, IB letters), **Deep Swing Profile** (volume distribution / dynamic fair value of the most recent long- or short-term swing), Anchored Profile (three clicks). No "Deep Profile" article; inputs undocumented.
- **DeepGamma**: GEX profile by strike, gamma heatmap (1-min), big flows, hedging profile, gamma envelopes, put/call walls, gamma levels, total GEX — computed from **tagged CBOE market-maker data, SPX only** (paid, from $37/month). Not reproducible from free data; Veltrix's Deribit GEX stays assumption-based (KNOWN_LIMITATIONS).

## Session-18 additions (www.deepcharts.com/helpcenter, read December 2026)
- Read and built: Instant Speed of Tape, Session Imbalance, Volume / Delta Sprint, Auction Gap Tracker, Confluence Identifier, Volume Swing, Important Levels, Gap Detector, Delta % Highlight, Market Statistics, Deep Delta.
- Logic not published, so not reproduced: Deep Wall, Deep V-Tracker, Deep-M Effort. Deep Pattern Builder is covered by VFL formulas with the scanner and the back-tests.
