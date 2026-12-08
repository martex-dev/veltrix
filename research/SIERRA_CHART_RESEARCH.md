# Sierra Chart — Research Dossier

Research date: 2026-11-28. Sources: sierrachart.com docs — NumbersBars.php (partly verbatim, partly via summary), StudiesReference.php (full), ChartSettings.php (bar period section), ChartTrading.html, GlobalTradeSettings.html, Contents.php. ChartTradingDOM.php / SierraChartTradingDOM.php → 404.

## 1. Numbers Bars (footprint)
Sierra Chart's footprint. Needs intraday 1-tick data, does **not** need depth. Up to **3 numbers columns** per bar + up to 3 pullback columns.

### 1.1 Text types per column
No Text · Bid Vol x Ask Vol (delimiters: x, |, space, double space) · Ask Vol Bid Vol Difference (delta per price) · Ask Vol Bid Vol Difference **Diagonal** (+ Bid Side / Ask Side / Dominant Side variants) · Volume · Trades · Dominant Side Volume Percent · Price.

**Diagonal comparison** (key definition): Bid at price P vs Ask at P+1 tick; Ask at P vs Bid at P−1 tick. This is the standard "diagonal imbalance" used across all platforms.

### 1.2 Background types
Full · Dominant side (+outline) · Volume Profile (+outline, right aligned) · Ask-Bid difference profile · Ask/Bid split profile · Volume profile across all columns · split profile across bid & ask.

### 1.3 Colouring methods (21 background / 20 text)
Volume %, Trades %, AskVol/BidVol %, dominant-vs-volume-at-price %, above/at-or-below last, dominant side %, diagonal dominant %, diagonal difference (actual), diagonal difference % of bar range, volume actual, trades actual, dominant actual, difference actual, separate ask/bid actual, separate diagonal %, separate %, dominant total volume actual, difference % of max dominant side, diagonal dominant actual.
Each column: 4 Up + 4 Down colour ranges (Range 0–3), **Percent compare thresholds** (default .25/.50/.75; diagonal ratio examples 1.5/2/3) and **Actual volume thresholds** (e.g. 100/200/300).

### 1.4 Other inputs
Bold threshold · text threshold · minimum volume compare threshold · "Enable diagonal compare with no data at high/low" · "Bid/Ask ratios with zeros as ones" · highlight max/min (based on total/bid/ask/delta/trades/price) from bar or daily data · POC highlight (none / column N / all / with extension line until future intersection = **naked POC**) · highlight equal bid & ask · **highlight nonzero bid&ask at high/low** (= unfinished auction detection) · open/close markers (arrows, bars, boxes, candle body) · last trade highlight · font size auto min/max · large number formatting · volume multiplier · pullback columns (live developing high/low pullback delta) · volume filtering (filter trade completely or not).

### 1.5 Numbers Bars Calculated Values (per-bar statistics) — ~69 values
Delta, total, delta change, positive/negative delta totals, ask total, bid total, max/min delta within bar, cumulative delta (day / all), delta %, number of trades, total volume, volume per trade, volume per price, ask %, bid %, POC volume, POC price, CVD high/low, delta to max/min, tick delta, cumulative tick delta, finish delta, volume/sec, high/low pullback delta, CD minus delta, cumulative volume, range, diagonal positive/negative delta sums, low bid %, high ask %, up/down tick volume and difference, average bid/ask trade size, bid/ask volume per second, median ask/bid volume, dominant %, average nonzero ask/bid, delta per tick, **sum bid pull/stack, sum ask pull/stack**, pull/stack sum diff, volume above/below POC, time since touched high/low, average ask/bid volume per price, bar duration, daily/weekly range.

## 2. Trading DOM
Columns (verbatim names): Price · Buy Order · Sell Order · Last Size · Cumulative Last Size · Combined Bid/Ask Size · Bid Size · Ask Size · Bid Size/Buy · Ask Size/Sell · Profit & Loss · Recent Bid Volume · Recent Ask Volume · Current Traded Bid Volume · Current Traded Ask Volume · Current Traded Total Volume · Current Traded Ask Minus Bid Volume · Current Traded Diagonal Ask Minus Bid · **Bid/Ask/Combined Market Depth Pulling/Stacking** · Label · Bid/Ask Number of Orders · Bid/Ask/Combined Market Orders · General Purpose 1/2.
Column options: title, alignment, auto sizing, show volume bars, size suffix, reorder, vertical lines, **combining price levels** (ladder aggregation).
Settings: depth totals, spread, depth %, clear current volume on new position, recent bid/ask timeout ms, reset recent volume on bid/ask change, max pulling/stacking levels, limit pull/stack to current depth, add trade volume to pull/stack, recenter.
Pulling/Stacking definition: change in displayed size at a price since a reference (e.g. since last time price was at level) — net of trades if "Add trade volume" is on (so that consumption by trades is not counted as pulling). Veltrix implements this precisely: `pullStack = Δsize + tradedVolumeAtLevel` (when compensation is on).
Trading features: chart trading (right-click entry), stop-limit, OCO, attached orders (brackets), drag-to-modify, estimated position in queue, P&L open/daily/closed, daily volume profile on DOM, market-depth historical graph.

## 3. Bar period types (intraday)
Days-Mins-Secs (incl. seconds & ms) · Volume per bar · Number of trades per bar · Range: Standard / New Bar on Range Met / True / Fill Gaps / Open=Close / New Bar on Range Met & Open=Close · Reversal (amount-minLength) · Renko · Aligned Renko · Flex Renko (+ inverse) · **Delta volume per bar** · **Price change bar** · Monthly · Point & Figure (box-reversal) · Gap fill options. Historical: weekly, monthly, quarterly, yearly, days per bar.
Additional chart styles via studies: Heikin-Ashi (+smoothed), Kagi, Three Line Break, P&F, Renko enhanced, Value Chart, candles without tails.

## 4. Studies (≈500 entries, alphabetical on the reference page)
Categories (Veltrix grouping): order flow/tick (Ask/Bid volume, cumulative delta bars by volume/trades/up-down tick, large volume trade indicator, number of trades bid/ask, volume by price, VbP threshold alerts, market depth historical graph, bid ask depth bars), volume-based oscillators (CMF, Chaikin, OBV, PVT, MFI, Force, Klinger, NVI/PVI, A/D, EOM), ~25 moving averages (SMA, EMA, WMA, DEMA, TEMA, Hull, ALMA, KAMA/adaptive, VIDYA, ZLEMA, T3, Wilder, triangular, sine-weighted, VWMA, EVWMA, linear regression, median), oscillators (RSI variants, Stoch variants, Stoch RSI, MACD variants, CCI, Williams %R, Ultimate, TSI, TRIX, ROC, momentum, Aroon, ADX/DMI, Vortex, Fisher, Ehlers cycles, Laguerre, Schaff, KDJ, CMO), volatility (Bollinger + bandwidth/%B/squeeze, Keltner, Donchian, ATR, historical volatility, STARC, std-error bands), structure (zig-zag, swing H/L, pivots, initial balance, TPO, value area lines, daily OHLC, Murrey, Square of 9), multi-chart arithmetic (spread, ratio, sum, overlay, correlation, covariance, z-score, R²), trading stats studies, spreadsheet/custom DLL studies, write-to-file.
Full alphabetical list lives in the source page; Veltrix implements the core statistical engine so most become parameterisations of shared primitives.

## 5. Other notable capabilities
Spreadsheets (formula studies), ACSIL C++ custom studies (DLL), chart replay, Trade Activity Log, Trade Service simulation, Chartbooks (workspaces), multiple chart linking.

## Crypto applicability
All footprint/DOM/bar-type features are fully reproducible from free exchange trade + depth streams. "Number of orders" columns need MBO/L3 (Coinbase/Kraken L3 publicly available; Binance/Bybit/OKX: OKX books show order count per level — usable for "Number of Orders" on OKX).

## Session-5 additions (doc/NumbersBars.php re-read 2026-11-29)
- **Pullback Column**: a Numbers Bar drawn after the last bar from volume-at-price accumulated since the most recent new high or new low of the last bar; resets on each new high/low and when a new bar starts (one price level right after a new extreme; two after a one-tick pullback). Up to three pullback columns, each with its own text type, background type and colouring method. Related inputs: show historical pullback ask/bid difference, historical high/low pullback colours, pullback separator, highlight non-zero bid&ask at high/low in pullback columns.
- **High / Low Pullback Ask/Bid Vol Diff** (Calculated Values): ask − bid volume since the bar's last new high (low); historical bars only, needs *Historical Pullback Data* in chart settings. Veltrix: identical to DeepCharts COT L / COT H.
- **Colouring methods** (background; text uses the same list): Volume %, Trades %, AskVol/BidVol %, Dominant AskVol BidVol to VAP %, Above/At or Below Last, Dominant Side %, Diagonal Dominant Side %, Diagonal Dominant to VAP %, Diagonal Dominant Difference – Actual, Diagonal Difference % of Bar Range, Volume – Actual, Trades – Actual, Dominant – Actual, AskVol BidVol Difference – Actual, Separate Ask/Bid – Actual, Separate Diagonal %, Separate %, Dominant Total Volume – Actual, Difference % of Max Dominant Side, Diagonal Dominant – Actual (+ None). Earlier dossier count of 21 included "None".

## Session-7 additions (read 2026-11-29: StudiesReference/TimePriceOpportunityCharts.html, StudiesReference.php&ID=141 Volume by Price; tails of both pages only summarised)

### TPO Profile Chart — input groups
- **Rows & periods**: letter/block price increment in ticks (0 = auto); profile period length/unit; multiple fixed profiles / one at end / single profile from a start date-time; custom intraday sessions (up to 5); evening-session handling.
- **Sub-periods**: letter period length (default 30 min); two custom sub-period windows; handling of odd 30-min starts; display style Blocks / Letters / Horizontal bars; custom letter sequence; shading by time.
- **Value area & POC**: TPO VA % (default 70), optional volume-based VA/POC, "count 2 levels at a time" VA method, colour rows by % of POC; extend VA/POC: none / end of period / end of window / until future intersection.
- **Singles & poor extremes**: extend singles as lines or as shrinking areas (filled by later prices); singles compared with next sub-period only or all following; **poor high / poor low** (extreme rows with ≥ 2 TPOs, compared within a tolerance in increments; same profile, prior, or both).
- **Initial balance & ranges**: IB = N sub-periods; **IB extension levels 1–4 in %** (lines); opening-range / closing-range bars (minutes).
- **Highlights**: open, close, midpoint (TPO high/low midpoint or letter-count balance point).
- **Peaks & valleys**: none / both / peaks / valleys, sensitivity = rows compared above & below, include high/low, extend.
- Split and merge are right-click commands, not inputs.

### Volume by Price — input groups
- **Period type** (the key input): visible bars; multiple profiles by bar count or fixed time; one period at end; based on TPO chart; from start date-time; session start to end; all bars; **specified volume per profile**; **based on Zig Zag study** (swing profiles); trading-day start.
- **Ticks per volume bar** (default 2).
- **Volume bar calculation**: Total, Bid, Ask, Ask − Bid (delta), Diagonal Ask − Bid, Average trade volume.
- **Bid/Ask colouring**: none, separate bid/ask, difference, dominant side (full or partial), diagonal difference.
- **VA / POC / VWAP**: VA %, highlight VAH/VAL only, extend options, **developing POC & VA**, colour bars by % of POC, extend VWAP, **mean price & standard-deviation bands**.
- **Peaks & valleys** with sensitivity (no separate HVN/LVN input found in the part read).
- Display: draw method (filled/outline/hollow), width %, right-align, side-by-side profiles, numbers in bars (total, bid×ask, delta, trades, average size, % of total).

## Session-8 additions (doc/MarketDepthHistoricalGraph.php, doc/ReplayChart.html; page tails summarised)
- **Market Depth Historical Graph**: per bar column, the HIGHEST depth quantity seen at each price during the bar (option: last quantity instead); only the dominant side is drawn per level. Four colour ranges per side (min/max colours or background→max), thresholds as % of max or actual values, minimum intensity %, highest/lowest quantity for colouring (actual or % of max depth; option to colour values above the highest), scope of the max = all or visible bars; extend last known depth into empty bars (N minutes); depth column after the last bar (max or last); quantity numbers in bars and/or after the last bar with a secondary colour above a threshold; maximum levels around the last price; combine increment in ticks (auto). Needs recorded depth (per-day files, 10 days loaded by default).
- **Chart Replay**: modes Standard / Calculate Same as Real Time / Accurate Trading System Back Test / Calculate at Every Tick; speed multiplier (1 = real time, up to 100 000, changeable while running); jump back/forward by time, number of trades (forward only) or to the next bar; play / pause / stop; replay one chart, all charts, or charts with the same link number; skip empty periods (≥ 65 s gaps); start paused; market depth replays where recorded (full snapshots every 10 min, so depth fills in over the first minute).

## Session-18 additions (sierrachart.com docs, read December 2026)
- **Numbers Bars** text types and the **Calculated Values** formulas were read in full; bar types and Renko rules likewise.
- **Trade simulation**: market orders fill at the ask/bid; a limit buy fills when ask ≤ limit; stops trigger on the last price; if-touched orders; optional estimate of the position in queue; Day / GTC / GTD, with IOC and FOK treated as GTC in simulation; up to 400 simulated accounts.
- **Attached orders**: eight OCO groups; offsets as price, ticks or percent; trailing, triggered trailing and step trailing stops (sell stop, trail 5, step 2, from 100: at 102 the stop is 97, at 104 it is 99); several ways of moving to break-even.
- **Order types**: limit chase, limit touch-chase, triggered limit and stop, bid/ask triggering, volume-triggered stop.
- **Trading DOM columns**: pulling/stacking is a running change in depth with traded volume added back, reset when the best bid/ask changes (100 → 50 is −50; 50 → 40 with a trade of 5 is −5). Recent bid/ask volume resets, cumulative last size, market-by-order columns, clear commands.
- Not readable: SpreadsheetSystemForTrading, ChartTradeSettings, TradingDOM (404). ACSIL was not read beyond its purpose; Veltrix's SCRIPT and SHEET panels are equivalents in function, not in interface.
