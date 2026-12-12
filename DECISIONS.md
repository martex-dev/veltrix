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

## D15 — Venue-agnostic feeds (session 2, 2026-11-29)
`MarketFeed` interface + factory registry (`data/feeds.ts`); instrument ids carry the venue prefix (`BINANCE:`, `BINANCEF:`, `BYBIT:`, `OKX:`, `COINBASE:`, `AGG:`). All sizes are normalised to base units at the connector edge (OKX contracts × ctVal). Backfill is an optional per-venue capability (Binance by id, OKX by tradeId pages, Coinbase by trade id, Bybit last 1000 only).

## D16 — Multibook is USDT-perpetuals only
First version also summed Coinbase USD spot; live testing showed the aggregate book crossed by the spot/perp basis (perp bids above spot asks). Options were (a) price-adjust venues by a basis estimate, (b) keep crossed, (c) aggregate only like-for-like instruments. Chose (c): no silent price adjustment; spot venues stay separate. Buckets use the coarsest component tick, bids floored and asks ceiled so no venue's price is ever improved.

## D17 — Coinbase order-level data via REST level-3 snapshots
Coinbase's `full`/`level3` WebSocket channels now require authentication (verified). The public REST `book?level=3` returns every resting order (≈100k orders, ≈6 MB for BTC-USD, CORS-open). Veltrix polls it on demand (DOM › MBO, 20 s) for per-level order counts and largest single order — real MBO data, but snapshot-based, documented as such. OKX publishes live order counts per level in its L2 feed.

## D18 — Tick backtests reuse the live ingest path, with event-time latency
`runTickBacktest` feeds recorded/historical events through a fresh `MarketSession` so strategies see exactly the engine state they would have live; decisions execute after `latencyMs` of event time via the PaperEngine (book-walking when a recorded book exists; last ± N ticks when trades-only — disclosed).

## D19 — Order-level fills from public data (session 3)
Coinbase public `matches` carry `maker_order_id`; joining them to the level-3 snapshot (D17) tells us the size of the resting order that was hit, so "x% of a known large resting order consumed" is an OBSERVED event, not a heuristic. "Large" = max(p99, 10× median) of the snapshot — the plain p99 degenerated when most orders had identical sizes (caught by a unit test).

## D20 — Electron shell serves the build from a local HTTP server
Instead of `file://` (which breaks module workers and relative fetches) the main process serves `dist/` on 127.0.0.1 with a random port, plus the same allow-listed news proxy as the dev server (shared `config/news-feeds.json`). Same-origin `window.open` becomes a native window (multi-monitor pop-outs); everything else opens in the system browser. Electron's install script was approved individually in npm `allowScripts` (only `electron@33.2.1`).

## D22 — Cross-window sharing through `window.opener` (session 5)
Pop-outs are same-origin windows opened by the main window, so they can use the main window's objects directly. `core/shared.ts` returns the host's `SessionManager`, paper engine and provenance registry when they exist; a guest never puts its own objects into the host (they would die with its realm). Guests unmount React on `pagehide`, so every effect cleanup removes its listeners and releases its session refs in the host. If the host reloads (new registry) or closes, guests reload and fall back to their own connections. `sessionHooks` and the alert engine are deliberately NOT shared: hooks fire in the host's realm, and sharing them would let a guest register handlers that outlive it. Alternatives rejected: BroadcastChannel/SharedWorker (would need the whole engine moved off the main thread and every panel to read serialised snapshots — a rewrite for no user-visible gain while panels already render from shared memory).

## D23 — Portable desktop build without a packager dependency
`scripts/package-desktop.mjs` copies `node_modules/electron/dist` (already downloaded by `npm install`), removes `default_app.asar`, adds `resources/app` (dist, electron, config, minimal package.json) and renames the executable. Nothing new is downloaded. Not done: signing, icon/version resources, installer, auto-update, asar.

## D24 — Spot Multibook converts USDT with a quoted rate, not an implied one
`AGGS:<base>` = Binance spot (USDT) × Coinbase USDT-USD mid + Coinbase spot (USD). A rate implied from the two BTC books would align them by construction and hide the cross-venue basis; the quoted rate keeps the composite honest. The remaining gap (~1 bp observed 2026-11-29) is shown as "residual basis" next to the rate, and the book may cross by that amount. The USDT leg is re-bucketed whenever the rate changes.

## D25 — DeepCharts indicators as transparent re-implementations
Dynamic POC, Divergence Detector, Stop Spotter and Imbalance Rejector follow the behaviour described in DeepCharts' articles; their exact formulas are not public, so every rule is written down in `engines/deepIndicators.ts`, exposed in tooltips, and labelled HEURISTIC. Zig-zag swings are only used after the bar that confirmed them (no look-ahead).

## D26 — Sierra colouring methods are interpretations of their names (session 6)
Sierra's documentation lists the 20 Numbers Bars colouring methods but not their maths. Each is implemented from its name in `ui/canvas/fpColors.ts`: "Percentage" = a 0–1 ratio, "Actual" = value ÷ a user threshold (0 = auto: visible maximum), "Diagonal" = ask[r] vs bid[r−1] / bid[r] vs ask[r+1], "Separate" = bid and ask halves coloured independently. The module is pure and unit-tested.

## D27 — The tick-backtest worker loads its own events
Posting a million recorded events to a worker means a structured clone of every event per job. Instead the worker receives a source descriptor (recording id or symbol + time range), loads from IndexedDB / Binance REST itself and caches the last set, so a sweep or walk-forward after a run reuses it. Cancelling terminates the worker (the only way to stop a synchronous replay loop) and the next job starts a fresh one.

## D28 — End-to-end tests drive Electron over CDP instead of Playwright
Playwright would add a large browser download. The desktop app already embeds Chromium, so `scripts/e2e.mjs` starts it with `--remote-debugging-port` and a throw-away `--user-data-dir` and speaks the DevTools protocol over the WebSocket that Node ships. The same suite runs against the dev Electron and the packaged build.

## D29 — Live footprint rebuilds stay on the main thread
Measured: a 500k-trade rebuild with imbalance analysis takes ≈19 ms and incremental updates are O(1) per trade (TESTING.md › Performance). Moving it to a worker would force every overlay to work from serialised bars for no visible gain, so it stays where the panels can read bars directly.

## D30 — Portfolio P&L attribution excludes rebalancing transfers (session 7)
When sleeves are rebalanced, capital moves between them. Measuring a sleeve's P&L as end value − start value counted that transfer as profit (a live run showed ETH at +5.8 % own return but $13K "P&L" on a $25K sleeve). Each sleeve now accumulates only its return-driven changes ((raw equity change) × current scale); the sleeve P&Ls sum exactly to the portfolio P&L (unit-tested).

## D31 — DOM Power is computed from the recorded heatmap columns
MotiveWave records DOM Power from the moment the study opens. Veltrix already samples the whole book (±3 %) every 250 ms into the heatmap history, so DOM Power covers everything since the session connected and needs no second recorder. Depth beyond the heatmap range (±3 %) is not included.

## D32 — Point & Figure box sizes are rounded to readable steps
A box of "0.25 % of price" gives levels like 147.33; P&F levels are meant to be read, so the box is rounded to 1, 2, 2.5 or 5 × 10ⁿ. Kagi uses the unrounded % as its reversal amount.

## D33 — MotiveWave strategies: documented rules, stated fill-ins (session 8)
Ten strategies were ported where docs.motivewave.com gives the indicator and the signal. Where a page names "guides" without values (Coppock, Ease of Movement, Center of Gravity, Fisher), Veltrix uses the zero line (or the re-centred COG middle) and says so in the strategy description; Fisher uses Ehlers' 1-bar signal lag. Strategies whose formulas were not published (Twiggs, RVI, SMI Ergodic, Starc, Mass Index, DPO, Price Zone) were not invented. Every ported strategy is checked for determinism and for no look-ahead (a run on the first 1,000 bars equals the first 1,000 bars of the full run).

## D34 — Zip with the OS tar instead of a zip library
Windows 10+ ships bsdtar (`System32\tar.exe`), which writes zip archives; macOS/Linux use `tar -czf`. The System32 path is explicit because Git's GNU tar can shadow it on PATH and reads `C:` as a remote host (it failed exactly that way on this machine).

## D35 — Bookmap add-ons rebuilt from their published descriptions (session 9)
The knowledge base is rendered client-side, so it was read in a real browser. Absorption and Sweeps follow the stated rules (per-price vs all-prices threshold, minimum distinct levels, automatic size = multiplier × σ of traded volume); Liquidity Tracker uses the published formula Σ q·2^(−d/half-life). The MBO-only parts (order-size filters, exact stop/iceberg identification) are replaced by Veltrix's labelled MBP heuristics. Automatic thresholds are computed over the 5 minutes before "now" and applied to the whole visible range (simpler than Bookmap's rolling recomputation; disclosed in the tooltip).

## D36 — Window icon without native tooling
`scripts/make-icon.mjs` rasterises the favicon design with signed-distance anti-aliasing and writes a PNG with Node's zlib. Electron uses it for windows and the taskbar; embedding it in the .exe resources would need rcedit (a download), so the file icon stays Electron's.

## D37 — Alerts on drawings are evaluated in time, not on screen (session 10)
A trend-line alert compares each trade with the line's value at that trade's timestamp (the line is extended to the right as a ray and does not exist before its first point), so a rising line can be crossed by a flat price. Alert rules live in the main window's store; pop-outs do not offer the button because their separate alert store could overwrite the main window's saved rules.

## D38 — Liquidity Marker ranks changes inside the visible prices
The first live test showed the top-N changes were large walls far outside the view, so nothing was drawn. Bookmap marks what is on the heatmap, so only rows inside the visible price range compete for the top N. Outside Liquidity shows "no book recorded" at a left edge earlier than the first recorded column instead of silently using a later column.

## D39 — Trade Impact only where order ids are public (session 11)
Bookmap's Trade Impact needs MBO. Of the free crypto feeds only Coinbase publishes taker and maker order ids in its public matches, so tapes are grouped by taker id there and classified from the maker ids; large-order sizes come from the polled level-3 snapshot. On Binance/Bybit/OKX the feature is not offered (no heuristic substitute), so nothing is labelled "observed" that is not.

## D40 — Data tables as the text alternative for canvas panels
Describing a heatmap or footprint in prose would be lossy; the panels that carry numbers (DOM, profile, footprint) render the same data as an HTML table on demand, with captions that state the summary (best bid/ask, POC/VA, OHLC/volume/delta). Tables refresh once a second so screen readers are not flooded (aria-live off).

## D41 — Trading statistics only claim excursions they can see (session 12)
MAE/MFE need the price path while a position was open. The app keeps only the trades loaded in the current session, so a position opened before that history would get an understated excursion. The range function returns "unknown" unless the loaded trades cover the whole interval, and MAE/MFE start as unknown rather than 0 (found during the live check: a 50-minute position showed MAE 0.00 from a 20-minute history).

## D42 — Cancelled book from level-3 snapshot differences
Coinbase's streaming order feed needs authentication; its public level-3 REST snapshot does not. An order present in one snapshot and absent from the next, not fully filled by the public matches in between, was cancelled (or reduced) in that interval — observed, but only at the 20-second snapshot resolution, which the MBO Lens states.


## D43 — Order automation lives in the paper engine and only tightens stops (session 13)
Bookmap's Execution Pro runs beside the order entry. Veltrix evaluates breakeven / trailing rules inside the simulated engine on every trade, right after stop triggers and limit fills, so a moved stop is effective from the next print and replay behaves the same as live. A rule may only move a protective stop in the position's favour; it never loosens one the user placed. Payup and VWAP orders are left out: both send new orders on the user's behalf and need execution semantics the simulator would only guess.

## D44 — Large-trade alerts on reconstructed tapes, labelled (session 13)
Bookmap alerts on tapes rebuilt from order ids. Only Coinbase publishes taker ids; there the alert uses those tapes. Elsewhere one aggressive order shows up as fills sharing side and matching timestamp, so the alert merges those (as the tape engine does) and says "reconstructed" in the message. A live check on Binance futures found 1,095 of 5,600 same-timestamp groups with several fills (up to 124) in 22 minutes.

## D45 — Reduce-only is enforced when an order fills, not only when it is placed (session 14)
The paper engine checked reduce-only at placement. A bracket stop sized for the whole entry could therefore flip the position after a manual scale-out. Fills now clamp a reduce-only order to the open position and cancel its remainder; with nothing left to reduce it is cancelled, and its OCO sibling with it. Brackets are created on the entry's first fill and grow with later fills, so a partly filled entry is protected. The OCO group counter is restored with the account, so a new bracket cannot share a group with a restored one.

## D46 — Heatmap image rebuilt only when it can change (session 15)
The 8-hour soak showed the visible Multibook workspace at 0.7 of a core once its 5-minute views had filled (minutes after start it was 20 %). The heatmap rebuilt its whole image on every frame: a new full-size Float32 buffer, `Math.pow` per pixel, and string-keyed maps for the trade bubbles. The image now depends on a key (heatmap version — one new column per 250 ms —, one-pixel scroll steps, view and colour settings) and is rebuilt only when that key changes; the buffer is reused, the gamma curve is a 1024-step table, bubble keys are numbers. Best-of-book selection (`topLevels`) no longer copies and sorts the whole book for a few levels. Measured with `scripts/render-cost.mjs --only "Order Flow" --warm 360`: heatmap 329 → 108 ms/s, main thread 45 → 20 % busy.

## D47 — Timers that matter run from a worker (session 16)
The second soak recorded one composite-book column a minute after its window was covered. Chromium slows the timers of hidden pages to 1/s and, after a few minutes, 1/min. WebSocket messages still arrive, so single-exchange books stayed right, but everything on a timer fell behind: the Multibook book (100 ms), tape alerts (250 ms), formula alerts, reconnects, keep-alive pings. A pop-out on a second monitor with the main window covered was affected too. `core/clock.ts` drives these timers from a dedicated worker, which browsers do not slow; the desktop app also switches the throttling off. Drawing is deliberately not included: a hidden window should not draw.

## D48 — Heatmap history stored as changes (session 16)
The soak figures counted only the JS heap; typed arrays are outside it. A Binance BTC heatmap column held about 2,600 rows (31 KB), and a session keeps 14,400. The renderer reached 1.07 GB of private memory in 27 minutes on Multibook. Columns now store only the rows that changed, with a full column every 64; a column is rebuilt by replaying from the last full one into a dense array. Sizes stay exact. Measured live with four sessions of about 4,100 columns: 256 MB → 23 MB. Rejected: 16-bit sizes (not exact) and a cache of decoded columns (not needed at this speed).

## D49 — Heatmap drawn incrementally (session 16, extends D46)
D46 still repainted the whole image for each new column and re-read every trade in view on every frame, so the cost followed the market. Pixels and bubble slices now sit on an absolute time grid: scrolling moves an offset, an update paints only from the newest column on (`engines/heatRaster.ts`), and each trade is read once (`engines/tradeBubbles.ts`). Bubbles also stop changing members as the view scrolls. Both are tested against a from-scratch rebuild. As a backstop, data-driven redraws of any one panel are limited to 15 % of the main thread (`drawGap`); user input is drawn at full rate. Order Flow after 5 minutes: heatmap 252 → 45 ms/s, main thread 65 → 24 % busy.

## D50 — What someone is waiting on stays connected (session 17)
Sessions close 30 s after their last panel. That also silenced simulated stop-losses and alerts on that instrument, with nothing on screen to say so. `data/keepOpen.ts` now holds every instrument with an open paper position, a working order or an alert (checked every 2 s; a failed connection is retried after a minute). Formula alerts poll candles and are not held. Cost: one connection per such instrument, the same as a panel.

## D51 — A failed recording ends, it does not skip (session 17)
When a write to IndexedDB fails (disk quota), the recorder stops and shows the reason. Going on after a gap would replay a wrong order book; a recording that ends early is still correct. Writes are chained so chunks cannot be stored out of order.

## D52 — Venue share only over depth every venue publishes (session 17)
"Within ±0.5 %" compared a book that reached ±0.5 % with one whose 200 published levels ended after a few hundredths of a percent, so the share mostly measured how much each exchange publishes. The distance is now the widest one that all books cover on both sides, shown next to the figure (live BTC: ±0.055 %).

## D53 — Funding intervals come from the exchange (session 17)
Annualised funding assumed 8 hours. Binance reports 466 listed symbols at 4 h and 7 at 1 h, so the figure was off by 2× or 8× for more than half. `fundingInfo` supplies it; if it cannot be loaded the interval is unknown rather than assumed.

## D54 — Symbols are checked before a link group moves (session 17)
Any word was accepted as a symbol: a mistyped command pointed a whole link group at an instrument that does not exist. Once the Binance lists are loaded (on focusing the command line) unlisted symbols are refused. Explicit ids (`BYBIT:…`) are taken as given.

## D55 — Patterns, levels and confluence are labelled heuristics (session 18)
The ratios are the published ones; the tolerances are ours because no vendor publishes theirs. The interface and registry say so.

## D56 — Exits live in the paper engine (session 18)
Exit strategies, trailing and chasing run where fills happen, not in the panel that created them, so they keep working when the panel is closed. The same holds for alerts that place orders: simulated account only.

## D57 — Economic calendar from a public weekly export (session 18)
Read through the local allow-listed proxy. It has no results, so ECO is a schedule and never shows an "actual" column. Reminders are off until switched on.

## D58 — The spreadsheet answers from a cache (session 18)
Formulas never wait for the network: a market function returns what is cached and asks for the rest, and the sheet recalculates when it arrives. A block that would cover filled cells is an error, not an overwrite.

## D59 — Scripts run in a worker and start by hand (session 18)
No network, no imports, no code built from text; a script that stops answering is ended. Scripts never start by themselves after a restart, and simulated orders need a separate tick.

## D60 — The footprint chooses its detail by the pixels it has (session 19)
One function (`lod`, ui/canvas/lod.ts) turns bar width and row height into the opacity of candles, histograms and numbers, so levels fade instead of switching. The 1×/2×/4×/10× buttons multiply an automatic base row of about 0.004 % of price ($2 for BTC), because one exchange tick ($0.10) would be unreadable. Context (session profile, VWAP, previous day) comes from one-minute candles: trades are loaded for about twenty minutes only.

## D61 — Heatmap colours are logarithmic between two percentiles (session 19)
Resting sizes span four orders of magnitude; the old power curve up to the 97th percentile painted everything mid-blue. Colours now run on a log scale from the 40th to the 99.2th percentile of what is on screen. The limits ease towards a new measurement so the picture does not flicker, and jump only when more than three times off. Saturated colours are kept for anomalies (imbalances, icebergs, absorption, outsized trades).

## D62 — New default workspace for existing users (session 19)
The saved state carries a revision. Below 2, the Flow Desk is added once in front of the user's workspaces, whose layouts stay; heatmap settings that only repeat the former defaults are dropped so that the new look applies. Closing the Flow Desk keeps it closed.

## D63 — Long profiles come from candles and say so (session 20)
Trades are loaded for about twenty minutes. Profiles and VWAPs reaching further back are built from candles, each candle's volume spread evenly over its range, and the panel names that source. TPO needs only highs and lows, so it is exact to the candle. "RTH" means the US cash session (09:30–16:00 New York, following daylight saving); crypto itself never closes.

## D64 — Sharing the bar size is opt-in per panel (session 20)
Symbol and crosshair follow the link group in every window. The bar size follows only where "sync" is on, because the Flow Desk deliberately shows different bar sizes side by side.

## D65 — Exchange requests are served in order, history last (session 20)
Binance allows a weight per minute. Light requests used to overtake heavy ones, so with many panels open the 24-hour tickers could wait for minutes behind trade history. The limiter is now a queue, and loading history yields to everything else.

## D66 — The desktop app always uses the same local port (session 21)
Browsers keep stored data per address, port included. The app used any free port, so every start began empty. It now uses port 47815 and warns if another program holds it; starting Veltrix twice brings the first window to the front. Tests use a free port with a throw-away profile.

## D67 — Updates install on closing, never by themselves (session 21)
A newer release is downloaded in the background. A trading screen must not disappear, so it is installed when the app is closed, or at once if the user clicks the notice in the status bar. The installer is per user, so no administrator prompt appears.

## D70 — Combine free data across venues instead of trusting one (session 24)
The user asked for more free data, combined smartly. One exchange is one view of the market; the same asset on eleven venues says where price is formed, who pays a premium, and whether spot or perpetuals are pushing.
- **Six more venues, chosen for what they add.** Kraken, Bitstamp and Bitfinex are the large USD spot books (the reference for index prices); Upbit is the Korean market and its premium; Hyperliquid is the largest on-chain perpetual book; Bitget the fourth USDT perpetual by open interest. Each runs through the same feed interface, so every order-flow panel works on them.
- **Books are checked, not trusted.** Kraken's CRC32 checksum is verified on every update and a mismatch resubscribes and marks a gap; Bitget's sequence chain does the same. Bitstamp and Upbit send whole top-N books, which are diffed locally so vanished levels are removed.
- **Hyperliquid in two layers.** Its fast book (about twice a second) has five levels; the full 20-level book only comes every 10-15 s. The two are merged: the inner levels from the fast push, the outer from the slower one. The limitation is listed.
- **The composite is spot only.** Perpetual volume is several times spot volume, so a volume-weighted median over all venues was a perpetual price and made every spot venue look a few basis points rich. Exchanges build perpetual index prices from spot books; Venue Lens does the same, so a perpetual's premium reads as its basis. Upbit is left out of the composite so the Korea premium shows as a premium.
- **USD is USD.** USDT legs are converted at the live Coinbase USDT-USD mid, KRW at the ECB daily fix (frankfurter.dev), carried over weekends, and the Korea premium is also shown against Upbit's own KRW-USDT, which removes the FX question.
- **Lead/lag is a statistic, said as one.** Cross-correlation of 200 ms mid returns with the average of the other venues, over ±2 s. Without 20 price changes in the window it says so; when every venue moves within the same 200 ms it says that instead of naming a leader.
- **A relay for the few sources without CORS**, with an allow-list of hosts and paths (see DATA_SOURCES). No keys, no sign-ins, GET only.
- **Macro from an unofficial endpoint, labelled.** There is no free, keyed-free, CORS-friendly source of index and futures closes. Yahoo's chart endpoint works through the relay; CTX says it is unofficial and lists its errors instead of guessing when it fails.

## D69 — The data palette: quiet by default, bright only where it matters (session 23)
D68 calmed the chrome; this calms the data, with the user's permission to change colours, layouts, charts, the heatmap and the footprint.
- **Heatmap ramp (ember, the default).** The lower third of the scale stays within a few steps of the background and the middle is a muted slate; amber and cream are kept for the top eighth. Before, ordinary resting size drew the whole book as blue stripes and the walls had to compete with it. Other palettes are unchanged.
- **Two brightness levels for buying and selling.** Ordinary buy and sell are a balanced green and red of similar lightness; the green moved away from the teal accent. The anomaly ("hot") versions stay brighter and more saturated, but under neon (saturation below 0.65), so an anomaly still stands out without glowing. Anomalies keep their second cue (outline, weight or size) from session 19.
- **No stray hues.** Neon magenta, pink, cyan and orange literals across the canvases were mapped to the palette's toned equivalents; pure white and black became the ramp's text and background.
- **Real weights.** JetBrains Mono is loaded in 400 and 500 only, so a canvas `bold` was a synthetic smear. Emphasis is now 500.
- **Chart legend.** Labels in the muted text colour, values in the text colour, only the change and delta in green or red; every legend line sits on a plate so it reads over candles. Study colours start with amber and end with teal, so a study line never looks like a selection.
- **Footprint.** The liquidity behind the bars fades further at the number zoom and is snapped to whole pixels (overlapping half-transparent strips drew seams). Stacked-imbalance zones are a soft band with hairline edges and a solid left edge where they started, not a box: boxes stacked over many bars read as a grid.
- **Flow Desk proportions.** Row 0.24 / 0.56 / 0.20, footprint over heatmap 0.54 / 0.46, tape over paper 0.55 / 0.45. Saved workspaces are the user's: the upgrade (workspace revision 3) only moves the dividers of a Flow Desk whose dividers still have the old preset values exactly.

## D68 — The interface is quiet, the data carries the colour (session 22)
Traders look at the screen for hours, and the anomalies have to stand out. So the frames, toolbars and text use the graphite ramp and hairlines. Teal marks only focus, selection and the main action. Saturated colour is left to the heatmap, footprint, tape and the data-source dots. Pressed toggles are a surface step, not a coloured outline. Icons come from one line set (lucide). Type is IBM Plex Sans for the interface and JetBrains Mono for figures, on one scale (10, 11, 12, 13, 15 px), with spacing on a 4 px grid.

## D21 — Optimisation in a Web Worker
Strategies are functions, so the worker rebuilds them from the strategy id or VFL formulas; results are trimmed to parameters, score and summary metrics before crossing the boundary. Falls back to the main thread if workers are unavailable.

