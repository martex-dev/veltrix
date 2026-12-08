# Jigsaw Trading (daytradr) — Research Dossier

Research date: 2026-11-28. Sources: daytradr.jigsawtrading.com — hmcontent.html (full TOC), recon.html, dands.html (partial), summary.html, auction-vista.html (short), pot.html, trade-simulator.html, desktop-options.html. Many sub-pages are listed in the TOC but not yet read (see RESEARCH_GAPS.md).

## Toolset map (from TOC)
Connections Manager · Trading Tools · Calendar · Analytics · Depth & Sales · Auction Vista · Reconstructed Tape · daytradr Charts (JT CSI, JT FootPrint, JT FootPrint Reversal, JT Market Profile; JT Swing, JT Cumulative Delta, JT FootPrint Stats, JT Volume Profile) · Summary Tape · Smart Gauge (Pace of Tape) · Widgets (news, economic releases) · Market Intelligence · Journalytix (journal, analytics dashboard, playbook, leaderboard) · Trade Simulator · Market Replay · Strategy Manager · Session Manager · Workspaces · Window snapping.

## 1. Depth & Sales (DOM + Time&Sales combined)
- Shows trades against depth, **pulling & stacking at all levels**, volume profile, as many depth levels as the feed provides.
- Sub-features from TOC: Trade Window, **Current Trades** (volume traded at bid/ask at each price since price arrived / reset), **Snapshot** (volume traded at a price the last time the market was there), Volume Profile, **Split Volume Profile** (bid vs ask), **Delta Price**, Tick Size Compression (ladder aggregation), Cross-instrument trading, Price columns & centre line, Alert column, Depth/Snapshot histograms, Trade column, **LTQ** (last traded quantity), **Momentum Tails**, **Smart Queue** (queue position estimate), **Power Meters** (buy/sell aggression meters), Order Edit Window, Shortcut keys, Total at bid/ask, "Loading levels to D&S".
- Highlight rules: inside bid/ask rows, or depth over a threshold quantity; depth histogram bars.

## 2. Reconstructed Tape
Purpose: merge prints that the exchange matching engine split into many fills (one aggressive order sweeping many resting orders) back into one logical order, so you see "1 × 300 lot" rather than "60 × 5 lots".
Settings: rows, display duration (s), **Reconstruct Trades** on/off, update interval (prints per 250ms, ~25 suggested), **Block Trade size** highlight, **size filter from/to**, **Print mode** All / Buy only / Sell only (side-by-side tapes), **Algorithm**: Fuzzy vs CME-split.
Crypto implementation: crypto exchanges expose this explicitly — Binance `aggTrade` aggregates fills of one taker order at one price; additionally consecutive fills with identical timestamp and same aggressor side across prices = one sweeping taker order. Veltrix reconstructs: group trades with same `ts` (±0ms configurable window) and same side → one reconstructed print (VWAP price, total size, price range, level count). This is a *defensible* reconstruction because a single taker order is matched atomically with one timestamp.

## 3. Summary Tape
One row per change in inside market; shows inside bid/ask with depth and running delta (market buys − market sells). New row when price leaves the inside area; green up / red down; delta cumulative vs non-cumulative; least-significant-digit price formatting; alerts: price/delta divergence, iceberg, large quantity.

## 4. Auction Vista
Order-flow heatmap of real-time and historical order flow, launched from Depth & Sales. Sub-pages: chart components, settings, order/alert display, trading from Vista.

## 5. Smart Gauge — Pace of Tape + Market Balance
- Needle = current activity (trades over **POT lookback** seconds, default 20), scale from **POT average time** minutes (default 20), red marker = peak since reset, tuner for sensitivity.
- Market Balance: buys − sells over lookback seconds, shaded blue/red.
Veltrix: pace = trades/sec (and volume/sec) in lookback vs distribution over average window → percentile gauge.

## 6. Trade Simulator
SIM accounts with realistic limit fills (queue-aware) and slippage on market/stop orders; SIM orders tied to feed; replay accounts separate from live analytics.

## 7. Journalytix (journal/analytics)
Trade journaling, day journal, voice dictation, analytics dashboard with filters, playbook, day overview, leaderboard, profit seeker, news filtering, commissions handling.

## Crypto applicability
Everything here except broker connectivity is reproducible with free crypto data. Iceberg alert (MBP heuristic: executed volume at a level > visible size with refills) must be labelled as heuristic.

## Session-4 additions (pages read 2026-11-29: dscurr, dssnap, dsmeter, dspower, delta-price, dssmartq, dsparam, momentum-tails, ltq, market-replay)
- **Current Trades**: contracts traded against the inside bid/ask "this time around"; a price that leaves and returns restarts from 0 UNLESS it returns within the **Clear Trades Timer** (default 2500 ms). Clear buttons: all (F3, also clears split profile), all current trades (F4), above ask (F5), below bid (F6); left click = this window, right click = all windows.
- **Snapshot**: change in resting limit quantity at each price since the inside bid/offer last moved (pulling −, stacking +). Modes: *Delta* (net of what traded) / *Original* (size when the price became inside). Settings: Snapshot Depth, Snapshot Filter (min |change| shown), Merge Snapshot.
- **Power meters** (Trades / Depth / Snapshot): Trades = hit-bid vs hit-offer volume since reset; Depth = sum of first N bid vs offer levels (default 5); Snapshot = Σ|adds to bids| + Σ|pulls from offers| (bullish) vs Σ|pulls from bids| + Σ|adds to offers| (bearish) over N levels. Resets: new position, close position, new session, on clear current trades; "active only when position on".
- **Delta Price**: buys − sells per price since the column was activated.
- **Smart Queue**: estimated contracts ahead of your earliest order at a price (method undocumented).
- **LTQ**: last traded quantity per price; buy/sell/highlight colours; "Accumulate trades at price" option.
- **Parameters**: auto-center ticks, show depth history, print outliers, update interval (200 ms), update interval prints (20), momentum tails on/off + interval (Momentum Tails mechanics are only in a video — undocumented in text).
- **Market Replay**: Tradovate-only; date/time start, speed %, pause/continue.

## Session-7 attempt
- Auction Vista: jigsawtrading.com/auction-vista/ and /knowledge-base/ return HTTP 404 (2026-11-29). Not researchable from the public site any more; nothing implemented from it.

## Session-18 additions (read December 2026)
- **Journalytix** (jigsawtrading.com/journalytix): calendar, My Trades, dashboard, **Day Overview** (open, closed and running P&L, risk, news, economic releases with notifications five minutes before, one minute before and at publication), note prompt on a fill, journal queue, hashtags as filters, Profit Seeker, what-if rules, teams and leaderboards. Names of its metrics are not published. Built in JRNL and ECO; teams and leaderboards are not applicable.
- dsto, dsappear and the user guide return 404; daytradr.jigsawtrading.com is empty. Nothing more to read in public.
