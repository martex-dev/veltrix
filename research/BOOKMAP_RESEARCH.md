# Bookmap — Research Dossier

Research date: 2026-11-28. Method: official Bookmap knowledge base pages fetched and read (listed below); feature page; third-party pages only where noted. Descriptions are paraphrased.

## Sources read
| Page | Status |
|---|---|
| bookmap.com/knowledgebase/docs/KB-SettingUpAndOperating-HeatmapMainChart | read |
| .../KB-SettingUpAndOperating-HeatmapSupportingFeatures | read |
| .../KB-SettingUpAndOperating-HeatmapSettings | read |
| .../KB-SettingUpAndOperating-HeatmapTradedVolumeVisualization | read |
| .../KB-Indicators-CVD | read |
| .../KB-Indicators-LLT (Large Lot Tracker) | read |
| .../KB-Indicators-Imbalance | read |
| .../KB-Multibook-Introduction | read |
| bookmap.com/features | read |
| .../KB-SettingUpAndOperating-COB | 404 |
| Iceberg tracker, VWAP/POC, Replay run modes, Columns, Colour settings | **not yet read — see RESEARCH_GAPS.md** |

Legend for "Data": **D** = MBP depth (L2), **MBO** = market-by-order (L3), **T** = trades, **C** = calculated.
Legend for "Crypto/free": ✅ fully reproducible with free crypto data, ◐ partially / approximated, ❌ needs data not freely available.

## 1. Main chart (heatmap)
| # | Feature | Behaviour | Data | Config options | Crypto/free | Veltrix approach |
|---|---|---|---|---|---|---|
| B1 | Liquidity heatmap | Time on X, price on Y; each cell is coloured by resting size at that price at that time. Shows current and historical book. | D | colour map, intensity, greyscale, upper/lower cut-off, contrast, smoothing | ✅ (from moment of subscription; history only where *we* recorded it) | Canvas heatmap over a ring buffer of book snapshots (column per sampling interval). |
| B2 | Colour maps | Default black→blue→yellow→orange→red; two legacy greyscale maps. | C | dropdown | ✅ | Multiple palettes (Veltrix, Thermal, Greyscale, Mono-bid/ask). |
| B3 | Upper / lower cut-off | Sizes ≥ upper cut-off rendered at solid max colour; ≤ lower at min. Mode: percentile (e.g. 95% = top 5%) adapting to book, or absolute contract count. | C | slider %, absolute, "display lower cutoff" | ✅ | Percentile (adaptive over visible window) or absolute mode. |
| B4 | Auto contrast | Algorithm adjusts contrast from max book size and price distribution; re-adjust interval configurable or on every recentre. | C | contrast, brightness, adjust interval | ✅ | Auto-normalisation per visible window w/ gamma/contrast sliders. |
| B5 | Vertical smoothing | Auto (zoom-dependent), Manual (strength), None. | C | mode, strength | ✅ | Optional vertical blur on aggregated rows. |
| B6 | Aggregate market depth | Each level shows own size + cumulative size of all levels nearer to BBO. | D | checkbox | ✅ | "Cumulative" heatmap mode. |
| B7 | Manual market depth override | Limit number of visible depth levels each side of BBO. | D | N levels | ✅ | Depth-levels limit. |
| B8 | Extended market depth | For feeds without full depth, out-of-range levels keep last known size for the session. | D | checkbox | ✅ (Binance diff stream is ±1000 levels from snapshot; levels drifting out of range become stale) | Track "last seen" age per level; render stale levels dimmed and flag as *estimated*. |
| B9 | Depth reset | Reset inactive after N minutes; reset at end of day; reset now. | D | | ✅ | Book resync on gap detection + manual reset. |
| B10 | Volume dots (bubbles) | Executed volume aggregated per pixel-width time slice; X=time, Y=VWAP of slice; size ∝ volume relative to instrument average; colour = aggressor (buy vs sell gradient). | T | min displayed volume, min accountable dot volume, size, transparency, draw type (Gradient/Solid/Pie), 2D/3D, total vs delta, clustering (Smart / time / volume (with overflow carry) / price / price+aggressor) | ✅ | Trade bubbles with clustering modes, pie/gradient/solid. |
| B11 | Volume bars | Lower pane: volume per pixel slice, gradient by aggressor. | T | width 1–15 px, Gradient/Solid, clustering | ✅ | Bottom volume strip on heatmap. |
| B12 | BBO / last price lines | Best bid/ask and last trade drawn; min/max per pixel option; hide BBO on zoom-out with hide threshold + hysteresis. | D,T | | ✅ | BBO step-lines + last price. |
| B13 | Current Order Book (COB) column | Bar per price level of current resting size on the right side. | D | configurable columns | ✅ | Right-side COB histogram. |
| B14 | Large Lot Tracker | Approximates largest single order at a level; white line on COB bar. Thresholds: min % of level size (20%), min % vs largest visible bar (10%). Explicitly an internal approximation. | D (approx) | thresholds | ◐ — on MBP only, a heuristic: track the largest single *increment* seen at a level that hasn't been removed. Label as estimate. | Heuristic, labelled ESTIMATE. |
| B15 | Imbalance indicators | Order-book imbalance = (avg bid size − avg ask size)/(sum); volume imbalance = (buy aggressor vol − sell)/(sum). Over visible range. ±10% coloured. Price range (levels, % around BBO, all), distance weighting (half-life in levels), sound alert. | D,T | | ✅ | OBI + volume imbalance gauges with weighting/half-life. |
| B16 | CVD | Cumulative (buy − sell aggressor) volume. Symmetric / include-0 / compact scaling; min/max accountable size filter; chart-range or session; reset reference points; split buyers/sellers. | T | | ✅ | CVD pane with size filters, reset anchors, split mode. |
| B17 | Stops & Icebergs tracker | Detects iceberg refills and stop runs. Requires MBO. | MBO | | ◐ — MBP heuristic: executions at a level exceeding the displayed size while size refills (iceberg); sweeps through multiple levels in <X ms (stop run). Labelled HEURISTIC. | Heuristic detectors. |
| B18 | Tradermap / MBO filters | Filter market-maker bots. | MBO | | ❌ (no free crypto MBO; Coinbase/Kraken L3 exist publicly — see DATA_SOURCE_RESEARCH) | Future: Coinbase "full" channel L3. |
| B19 | Market Pulse | Large trades, sweeps, momentum widget. | T | | ✅ | Large-trade/sweep feed. |
| B20 | Multibook | Synthetic instruments aggregating books & trades across exchanges. | D,T | | ✅ | Aggregated book across Binance+Bybit+OKX (normalised to USD quote). |
| B21 | Nanosecond zoom | Deep time zoom into individual updates. | D,T | | ◐ (exchange timestamps are ms; Binance depth stream 100ms) | Fine zoom to raw event resolution; precision labelled. |

## 2. Navigation & supporting features
| # | Feature | Notes | Veltrix |
|---|---|---|---|
| B22 | Time-slice selector | Visible time range presets; propagates to synced charts | yes |
| B23 | Zoom (wheel on chart/axis, axis drag, zoom-by-drag box, Ctrl+Z undo) | | yes (wheel, axis drag) |
| B24 | Drag mode with keyboard nudge (arrow = 1px, shift = 10px) | | yes |
| B25 | Vertical re-centring modes: BBO / Trades / Last / None, tolerance % | | yes (auto-follow vs free) |
| B26 | Data tooltip (time, bid/ask, size at price, traded volume) | | yes |
| B27 | Crosshair w/ axis labels | | yes |
| B28 | Drawing tools (lines, rays, rectangles, extended rectangles, text, notes w/ alerts) | | partial (horizontal levels + notes) |
| B29 | Events list (raw events in a dragged region: trade/depth change, side, price, size, ns) | | yes — raw event inspector from recorder |
| B30 | Voice/sound alerts (OBI, iceberg, large trade, notes) | | sound + visual alerts |
| B31 | Snapshot / share | | PNG export |
| B32 | Chart synchronisation (master/subordinate) | | link groups |
| B33 | Data recording + replay of recorded feeds (tick-by-tick) | | yes — IndexedDB recorder + replay engine |
| B34 | Refresh/scheduled refresh | | reconnect / resync |
| B35 | Chart refresh rate (default 40 FPS), GPU accel toggle, presentation mode | | rAF throttle setting |

## 3. Packages / data notes
Free "Digital" plan covers crypto. MBO bundle (icebergs, Tradermap, Market Pulse) needs CME MBO. Bookmap is honest that LLT is an approximation — Veltrix follows the same labelling discipline.

## Session-4 additions (pages read 2026-11-29: Iceberg Orders Tracker, VWAP+POC, Columns, Run modes, Indicator display)
| Feature | Behaviour | Veltrix |
|---|---|---|
| Iceberg detection algorithms | Underflow (deprecated: trade > book size), Native (MBO, refills at the same price), **Resistance** (MBP: new orders appear on the passive side right after executions; "instantly added" window + size threshold) | Veltrix adds a Resistance-style refill counter to its MBP iceberg heuristic |
| Columns | COB (numbers/% of visible, aggregate mode), CVP/SVP (chart-range / session volume per price, split buy/sell), CTC/STC (trade counts), CQC (quote-update counts), **Quotes Delta** (liquidity added/pulled per price, resets on each BBO change), T&S (fills merged), Trading DOM, Notes (CSV), price alerts | DOM gains trade-count and quotes-delta (snapshot) columns |
| POC / VWAP lines from columns | POC & VWAP drawn from session or chart-range column data | existing VAP / VWAP |
| Column reset | now / scheduled / conditional (level idle > N ms) / double-click | DOM clear buttons |
| Run modes | Live, local simulation on live data, Replay (feed files; slider, speed, pause, skip to next data point) | existing |

## Session-8 attempt
- bookmap.com/knowledgebase/ renders client-side (only the page title is served) and /knowledgebase/docs/Addons-Absorption-Indicator returns 404 — the add-on pages (Absorption, Liquidity Tracker, Market Pulse, DOM Pro) are not readable without a browser session; left as a gap.

## Session-9 additions (knowledge base read in a real browser, 2026-11-29: Addons-SIT, KB-Indicators-Absorption, Addons-LT-Pro, KB-Indicators-Sweeps)
- **Absorption indicator**: per price level and per side (buys / sells separately), a mark when the volume traded at that price within a configurable time window exceeds a configurable size. *Automatic mode*: the minimum size follows the standard deviation of traded volume over the last *SD interval* minutes × an *SD multiplier* (higher = fewer marks). Icons offset from the trade dot with a dotted line, optional volume text, horizontal/vertical pixel aggregation of nearby icons (aggregated total shown), dot size/shape; sound / Telegram alerts with message templates. Backfill that is aggregated by the vendor gives different detections from real time.
- **Sweeps indicator**: same as Absorption but the size threshold applies to all price levels together and a mark needs trades on at least *X* different price levels within the window (aggressive buyers/sellers breaching liquidity).
- **Liquidity Tracker**: bid and ask liquidity over the whole depth with exponentially decaying weights by distance from the touch: LT_side = Σ qᵢ · 2^(−|pᵢ − p₀| / halflife) (distance in ticks; the UI calls the half-life "market depth"; best price weight 1). Options: *compute in money units* (q × price), *average per price level* (divide by Σ weights over non-empty levels). Sub-chart lines LT-Bid, LT-Ask and an imbalance line; smoothing option. Order-size filtering needs MBO (CME via Rithmic/BookmapData only). Rationale stated: avoids the flicker of a uniform N-level sum when the best price oscillates.
- **Stops & Icebergs (Sub-Chart)**: MBO-based detection of stop-order executions and iceberg executions incl. trade reconstruction; two CVD lines (stops: aggressor flags; icebergs: passive flags), order-size filter on order size (not trade size). *Accumulation modes*: SUM (from data start), EXPONENTIAL (half-life T), RESET every T, SLIDING window T, SAME_SIDE_SUM (accumulate buys until a sell appears and vice versa). Alerts on bursts: volume ≥ V within T; templates with ${type} ${symbol} ${side} ${size} ${price} (VWAP) ${time} ${multi} ${N}. Computed from subscription start, recomputed instantly when settings change. Automatic event aggregation under load degrades detection.
- Not read this session: Market Pulse, DOM Pro, Tradermap Pro, Liquidity Marker, Outside Liquidity, Correlation Tracker, Execution Pro (links present in the knowledge-base sidebar).

## Session-10 additions (read in a browser 2026-11-29: Addons-Liquidity-Marker, Addons-Outside-Liquidity)
- **Liquidity Marker** — mode *Liquidity Markers*: a marker where resting size at one price changed by more than a threshold within 5 s (increases and/or decreases selectable); *Auto calculate* derives the threshold from "number of markers to display" over the visible timeline (≤ 30 min); keep only the N largest changes; filter markers within N levels of the BBO (HFT clutter); overlapping markers aggregate as "total/count" (e.g. 112/3), separate lines for increases and decreases. Mode *Max Liquidity Levels*: highlight the N levels with the largest resting size above a threshold. Restricted-depth feeds can create false detections as levels enter/leave the window.
- **Outside Liquidity**: corner indicators on the heatmap — total ask size ABOVE the visible price range (top corners) and bid size BELOW it (bottom corners), at the left-edge time and the right-edge time. Modes: bid & ask liquidity / their difference (green if bids larger) / both. Options: limit to N levels beyond the screen, include the visible levels (start from the BBO), include price 0, half-life weighting by distance in levels.
- Not read: Market Pulse (web product), DOM Pro, Tradermap Pro, Correlation Tracker, Execution Pro.

## Session-11 additions (read in a browser 2026-11-29: Addons-DOM-Pro, Addons-Trade-Impact)
- **DOM Pro**: columns Price · OB/OS (own orders, drag to move, right-click cancel level) · Bid/Ask depth · RB/RA recent trades (reset timer ms; reset on range / position / recenter) · LTQ · PIQ (position in queue, MBO; simulated in Sim/Replay) · VPS/VPB/VPD split volume profile and SVP session profile (reset when price leaves a *Range Size* in ticks, or at a session open time) · Notes column (double-click, CSV import). Settings: auto-recenter after N ticks + previous-centre line, depth levels, *min depth highlight*, *depth highlight ≥ % of average visible depth*, volatility-range highlight of RB/RA fading over ms, *theo price* (position breakeven), click offset (ticks from the click) for limit entries, single-click-move (one order per side/type), font/row size, visible columns, global recenter shortcuts.
- **Trade Impact** (MBO): all fills of one aggressive order = one *tape*; large tapes get an icon classed by the resting orders hit — *Fragmented* (more than N resting orders, default 20, none large), *Concentrated* (≤ N, none large), *Large order survived* (hit a resting order ≥ large-order threshold that still has size left; square fill shows the remainder), *Large order consumed*. Buy icons violet above, sell orange below, offset line, volume and "/remaining" labels, hover details (volume, fills, size resting/filled/remaining, age), merged icons keep the most important glyph. Thresholds automatic (relative to a 60-min training period, default 60 %) or manual (150 tape / 25 large).
- Not read: Market Pulse, Tradermap Pro/Lite, Large Trades Alert, Trading Statistics, Trading Journal, Execution Pro.

## Session-12 additions (read in a browser 2026-11-29: Addons-Tradermap-Pro, Addons-Trading-Statistics)
- **Tradermap Pro** (MBO): a derived heatmap of an instrument with filters applied in order — *canceled book* (only cancelled orders, kept N s, aggregated per price) and *order duration* (only orders resting ≥ T) first, then *data filters* (bot remover, order size range, order size top-% with/without outliers near price 0, order change filters: changed/unchanged in price and/or size, optionally ignoring changes caused by trades, order-ID pattern / broker), then *transformations* (number of orders per price; distribution of orders by size — price axis replaced by size, optionally split bids/asks mirrored; average order size per price; price inversion −P or 1/P). BBO is recomputed after filtering (so trades can sit between the filtered BBO). Depth history only from when the source was subscribed.
- **Trading Statistics**: positions = flat-to-flat (PID); global PnL, open PnL, max PnL, ticks, commission, total trades, volume, buys/sells, wins/losses/scratches with %, orders cancelled. Per position: average price (or breakeven), entry/exit/total time, max/min price after the fill, max size, fills, PnL / running PnL, ticks, type (net of buy vs sell fills), **MAE/MFE**, **post-trade MAE/MFE and LTP after a user interval**, notes (15 chars), mode; CSV export, optional web journal.
- Not read: Market Pulse (separate web product), Tradermap Lite, Large Trades Alert, Trading Journal/Simulator, Execution Pro, Multi-Account Trading.

## Session-13 additions (read in a browser 2026-11-29: Addons-Large-Trades-Alert, Addons-Execution-Pro)
- **Large Trades Alert**: alerts on *tapes* (all fills of one aggressive order, reconstructed by aggressor id) ≥ a size; option "individual trade events" alerts on single fills instead; sound / popup / both.
- **Execution Pro** (order automation): disable brackets once in a position / re-enable when flat; no cross-side brackets; cancel brackets on flat; *cancel all orders on flat*; resize brackets when scaling out; resize / cancel an order after a partial fill; *breakeven stop* (after N ticks in favour move the stop to entry ± M ticks); *trailing stop* (after a trigger distance, keep the stop N ticks behind the best price); *payup* (when the bid touches your buy limit with a 1-tick spread and the ask is thin, chase up to N ticks); move limit / stop orders ± ticks by shortcut; *VWAP buy/sell* at a VWAP that resets every N seconds (aligned to the clock).
- Not read: Market Pulse (a separate web product), Tradermap Lite, Trading Journal/Simulator, Multi-Account Trading, Correlation Tracker.

## Session-18 additions (read December 2026)
- **Anchored VWAP** add-on and **Correlation Tracker**: read and built (HM › anchored VWAPs, correlation overlay).
- **Python API**: `create_addon`, subscriptions to depth, market-by-order, trades, order info, position and balance; a callback every 0.1 s; indicators registered as PRIMARY (over price) or BOTTOM (own pane) with `add_point`; send / cancel / move / resize order; settings parameters. **Java L1 API**: simplified and core variants, indicators, generators, a screen-space painter. Veltrix: the SCRIPT panel offers trades, book (20 levels, 10 × a second), bars, timers, price and pane lines, marks, parameters and simulated orders in JavaScript.
- Keyboard and colour pages of the knowledge base return 404; Market Pulse and the Multibook customiser are separate products that cannot be read.
