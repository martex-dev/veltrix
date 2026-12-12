# Testing

`npm test` — Vitest, 671 tests in 54 files (incl. `perf.test.ts` benchmarks), ~9 s. `npm run e2e` — 15 end-to-end checks on the real desktop app (below). `npm run build` additionally typechecks the whole project (`tsc --noEmit`).

| Suite | What it proves | Reference / oracle |
|---|---|---|
| `orderbook.test.ts` (9) | Book updates, best bid/ask, crossed-book cleanup, market-order book walking; Binance depth-sync procedure for spot (`U == u+1`) and futures (`pu == u`), stale/gap handling, first-event straddle rule after a fresh snapshot | Binance documented procedure; hand-built sequences incl. the live regression |
| `footprint.test.ts` (21) | Sierra pullback column (reset on new high/low and new bar, released on close); Aggressor split, delta, running max/min delta; time/tick/volume/range/delta bars; price grouping; size filter; deterministic rebuild; diagonal & horizontal imbalances incl. zeros-as-ones; stacked zones; unfinished auctions; value area; POC tie-break; naked POCs; absorption & delta-divergence heuristics | Hand-computed bars |
| `indicators.test.ts` (22) | SMA/EMA/WMA, Wilder RSI, Bollinger (population σ), TR/ATR, HV, stochastic, MACD, Williams %R, OBV, linear-regression slope, Heikin-Ashi; **causality of all 35 registered studies** (value at *i* unchanged by appending future bars); VFL parsing, precedence, history operator, delta variable, logic/ternary, crossover, error reporting, injection rejection | Wilder's RSI example; textbook values; hand calculations |
| `options.test.ts` (12) | Normal CDF; Black-76 vs Hull's example; put–call parity; delta/gamma/vega/theta/vanna/charm vs finite differences (both C and P); IV round-trip; arbitrage bounds; max pain, P/C, GEX sign conventions, smile construction & interpolation, 25Δ RR sign, payoff at expiry | Hull (Black's model), analytic identities, finite differences |
| `quant.test.ts` (20) | Mean/σ/skew/excess kurtosis, quantiles, correlation/beta, drawdown, VaR/CVaR, invNorm, perf metrics, Hurst on random noise; backtester next-open fills with exact fee arithmetic, **no-look-ahead** (strategy sees only bars ≤ i), stop-before-target, funding charges, daily loss halt, determinism; grid, genetic (seeded) optimisation, walk-forward OOS separation, seeded Monte Carlo | Excel KURT/PERCENTILE.INC, closed-form equity arithmetic |
| `engines.test.ts` (21) | DOM pulling/stacking with and without fill compensation, rolling expiry, "current traded since arrival"; reconstructed tape; pace & balance; OBI; observed vs heuristic events; heatmap bucketing and ring buffer; VWAP & σ; TPO counts, IB, single prints; volume profile; paper engine: book-walking market fills with fees, limit queue model, post-only, brackets/OCO with realised P&L, stop trigger, risk rejection, funding | Hand calculations |
| `replay.test.ts` (4) | **Replay determinism**: two independent replays → identical state hash (book, DOM volumes, tape, heatmap, VWAP, footprint); seek backwards then forward reproduces state; step-by-trade; replay clock follows event time | Self-consistency |
| `venues.test.ts` (7) | Spot Multibook: USDT→USD conversion of book and trades, re-bucketing on a rate change;  Bybit snapshot/delta/gap + taker & liquidation side; OKX contract→base conversion, order counts, seqId chain; Coinbase maker→aggressor inversion, L2 batches, L3 summarisation; Multibook bucketing (bids floored / asks ceiled), updates, venue tags, monotonic clamp | Hand-built venue messages |
| `tickBacktest.test.ts` (9) | Active trading window (warm-up / flat after); walk-forward IS selection, OOS tiling, determinism, anchored windows; batch runs with failure isolation; passive limit entries;  Determinism; execution only after latency; trades-only disclosure and fees; bracket exits; built-in tick strategies run on a book recording | Synthetic event streams |
| `deepIndicators.test.ts` (6) | Dynamic POC rolling window; zig-zag confirmation index; divergence (volume/delta) incl. no-look-ahead; stop-spotter rule conjunction; imbalance rejector at swing highs | Hand-built bars |
| `fpColors.test.ts` (5) | All 20 Sierra colouring method names render every cell; diagonal difference sign/size; percentage scaling; "actual" threshold saturation and auto scale; separate bid/ask halves | Hand calculations |
| `tbtWorker.test.ts` (2) | Worker handler loads a recording itself (fake IndexedDB) and returns exactly the in-thread result; cached events reused by the next job; batch; error reporting | In-thread run as oracle |
| `altCharts.test.ts` (5) | Point & Figure columns and reversals on a box grid, first-column volume; Kagi reversals and yang/yin flips at shoulders/waists; 3-line and 1-line break reversals | Hand-built candles |
| `portfolio.test.ts` (4) | Weight split, cash strategy stays flat, combined equity = sum of standalone sleeves, union timeline with late-starting assets, rebalancing, P&L attribution sums to portfolio P&L | Standalone single-asset runs as oracle |
| `mwStrategies.test.ts` (15) | Vortex vs hand calculation; Coppock warm-up; Elder Ray; VIDYA adaptivity; COG/Fisher direction; Klinger linear time; each of the 10 MotiveWave strategies trades, is deterministic and has no look-ahead | Hand calculations; prefix-run oracle |
| `bookmapAddons.test.ts` (6) | Absorption per price/side, Sweeps across levels with minimum levels, automatic threshold = k·σ, Liquidity Tracker formula incl. money/average options, the five accumulation modes, stop/iceberg signing | Hand calculations |
| `alertRules.test.ts` (5) | Horizontal and trend-ray line values (direction-independent, absent before the start), crossings against the line value at each trade time, absorption/sweep burst windows and one alert per burst, Bookmap template keywords and ${multi} | Hand calculations |
| `execPro.test.ts` (11) | Breakeven and trailing stops for longs and shorts (only tighten), merged log lines, cancel-all-on-flat, persistence and the settings save trigger; reduce-only clamp at fill time (no flip, cancel when nothing to reduce, OCO sibling cancelled), brackets on partial fills, cancel rest after partial fill, resize on scale-out, OCO groups after reload | Hand calculations |
| `chartAxes.test.ts` (9) | Price axis: log ranges never reach zero, exact price ↔ pixel, zoom/pan, grid; bar ↔ time on uneven bars; candles merged after a gap; price format of cheap coins | Hand calculations, round trips |
| `reconnect.test.ts` (7) | Re-subscribe and host fail-over, back-off, accept-and-drop servers, silent streams whose close event never comes, hung handshakes, final close, latency | Fake sockets and clock |
| `workspace.test.ts` (14) | Restoring saved workspaces (damaged ones dropped), blank workspaces, tab neighbours, resizing, unique ids, link groups, crosshair noise, recents, palette ranking, symbol checking | Hand-built states |
| `session17.test.ts` (23) | DOM clicks at every spread/row alignment, cancel in one row, stale fills; saved runs; CSV; instruments held open; recorder order and failure; venue share; paper equity, daily-loss limit across restarts, IOC remainder, log; liquidations; funding intervals | Hand calculations |
| `clock.test.ts` (4) | Worker-driven timers: repeat, cancel with a tick in flight, ticks queued behind a stall run once, fallback | Hand-built tick sequences |
| `heatHistory.test.ts` (4) | Change-stored heatmap columns are returned exactly, in any order, across roll-over, price drift, emptied rows and two-sided rows; memory; clear | Independent re-bucketing of the same books |
| `heatRaster.test.ts` (5) | Pixel placement; incremental repaint equals a full one through scrolling, gaps, late clocks and roll-off (max and last modes); colouring across the ring seam; cut-off | Full repaint, full sort |
| `tradeBubbles.test.ts` (7) | Incremental bubbles and volume strip equal grouping from scratch while scrolling/panning; each trade read once; draw budget; pace of tape and size percentile | From-scratch grouping, direct counts |
| `rateLimit.test.ts` (4) | After a 429 the whole host waits, other hosts do not; no requests during a ban; a cut-off backfill keeps its gap-free newest part | Fake exchange |
| `renderCost.test.ts` (3) | Bounded top-of-book selection equals a full sort on 200 random books (both sides, bounds, n across the fallback), OrderBook.top / DOM power meters unchanged, render-rate arithmetic | Full sort, hand calculations |
| `derivStats.test.ts` (3) | IV rank / percentile (flat window → unknown, gaps ignored), funding annualisation, OI-weighted 8-hour funding | Hand calculations |
| `profileWindows.test.ts` (2) | Anchored profile window bounds, delta per row | Hand calculations |
| `alertsWiring.test.ts` (6) | The alert engine against a fake session module: price crossing (one-shot), flow rules (kind, size, debounce), funding, absorption template, Large trades — reconstructed tapes with idle flush, Coinbase taker-id tapes, individual trades | Hand calculations |
| `session13.test.ts` (6) | Large-trade tracker (tape vs trade, idle flush), volatility regime percentile, block-trade auto threshold, workspace import normalisation | Hand calculations |
| `tradeStats.test.ts` (2) | Flat-to-flat positions incl. scale-in/out and a flip (fee split), MAE/MFE and post-trade excursions, scratch counting, unknown excursions without price data | Hand calculations |
| `mboLens.test.ts` (4) | Per-price order count/size/average, size-range and order-age filters before transforms, row grouping, cancelled-book window, size distribution | Hand calculations |
| `session19.test.ts` (18) | Semantic zoom levels, price rows, magnet, label spacing, walls, log colours, mark decluttering, session context, narrow ladder, Flow Desk upgrade | Hand calculations |
| `coverage.test.ts` (6) | Heatmap palettes, near/far liquidity sentiment, liquidity pulled vs added (executions excluded), REST rate limiter refill, perp funding signs, HVN/LVN on a two-hump profile | Hand calculations |
| `commands.test.ts` (7) | Symbol resolution, `SYMBOL`, `SYMBOL FN`, `FN CUR`, errors, recents; docking move/close in the layout tree | — |

## Bugs found by tests (kept as regressions)
- Normal-CDF approximation (1.2e-7) broke finite-difference Greek checks → replaced with Hart double precision.
- Futures depth sync produced spurious gaps when the snapshot was newer than all buffered diffs → straddle rule for the first live diff.
- Replay seek-back leaked heatmap `lastSample`, session diff counter (book pruning schedule) and detector state → reset on `resetState()`.

## Manual / live verification (2026-11-29, Chrome-based app pane, 1600×950)
- Order Flow workspace on BINANCEF:BTCUSDT: heatmap columns accumulate, trade bubbles over backfilled history, COB; footprint bars with imbalances/UA/stats; DOM pulling/stacking & current traded; reconstructed tape shows multi-level sweeps; dashboard gauges live. DIAG: depth 180 msgs / 0 gaps over 20 s.
- Options workspace: OMON chain, GEX with flip, smiles, live options flow.
- Quant workspace: MA-cross backtest with 1,000 historical funding settlements; optimiser heat map; walk-forward (5 windows); Monte Carlo.
- Terminal workspace: monitor, chart, news via proxy, derivatives positioning charts, screener.
- Execution: simulated market buy 0.01 @ 59,344.9, taker fee 0.2967 (= 0.01 × 59,344.9 × 5 bps ✓); flatten.
- Replay: 30-min historical trade window replayed at speed; DOM correctly reports "no order-book data (trades only)".

## Live verification, session 2 (2026-11-29)
- Multibook BTC: aggregated heatmap/footprint/DOM; venue-tagged tape; venue liquidity share (Binance ≈67 %, Bybit ≈17 %, OKX ≈15 % at the time); initial Coinbase-spot inclusion crossed the book → removed (D16).
- Coinbase DOM with MBO on: ≈102k resting orders per snapshot; #Ord / MaxOrd columns populated.
- TBT: 20-minute historical BTC perp window (11,391 events, 20 bars) → stacked-imbalance strategy, 3 trades with fees and assumptions.

## Live verification, session 5 (2026-11-29)
- **Cross-window sharing in Electron** (driven over the Chrome DevTools Protocol, `--remote-debugging-port`): a DOM pop-out reused the main window's `BINANCEF:BTCUSDT` session (refs 5 → 6, no registry of its own, footer "⇄ shared feed"); closing it restored refs to 5; an ETH pop-out created its session in the host; after the host reloaded, the pop-out reloaded and re-attached.
- **Packaged build**: `release/Veltrix-win32-x64/Veltrix.exe` served the app on 127.0.0.1, Binance book ready, news proxy 200, pop-out shared.
- **Spot Multibook** `AGGS:BTC`: rate 0.99907 (Coinbase USDT-USD), Binance 52% / Coinbase 48% of liquidity within ±0.5%, both venues in the tape, residual basis 1.1–1.3 bps (book crossed by ≈ $6 — expected, see D24).
- **Footprint overlays** on 85 live 400-tick bars: dynamic POC + envelopes drawn; 12 divergences, 4 rejections, 1 stop bar; pullback column rendered after the last bar.
- **Tick walk-forward** on 20 min of Binance BTCUSDT trades, 3 folds: per-fold IS window, chosen parameters, OOS return/trades; folds without enough IS trades fall back to the base parameters.

## End-to-end suite (`npm run e2e`, session 6)
Starts Electron (or `--packaged`: `release/…/Veltrix.exe`) with `--remote-debugging-port` and a throw-away profile, then over CDP: boots · live trades + synced book · every default workspace renders without a crashed panel · every other preset (Multibook, Replay, Blank) can be created and renders · a pop-out shares the main window's session (refs +1, then back) · a simulated market order fills and flattens · news proxy 200 / unknown feed 404 · no uncaught exceptions. 2026-11-29: **8/8 on both the dev Electron and the packaged build.** It found one real gap: the ＋ menu did not offer the Multibook and Replay presets (fixed).

## Session 24 (2026-12-12)
695 unit tests in 56 files (new: `tests/session24.test.ts`: book diffing, Kraken checksum, Hyperliquid book merge, Bitfinex rows, relay allow-list, spot composite, taker flow, lead/lag on a synthetic leader, premium history, FX conversion, OKX and Bitfinex liquidations, Yahoo and Treasury parsing). Live scripts: `npx vite-node scripts/venues-live.ts` (each new venue: instruments, synced book against its checksum or sequence, no crossed book, five-minute backfill; all six passed) and `scripts/xex-live.ts` (funding and OI from all nine venues). The end-to-end suite gained a data-relay check (listed sources answer, unknown ids get 404, traversal is refused): **16/16 on the installer's build**; in that build Venue Lens had all 11 books and Market Context every source, Yahoo and the Treasury curve included.

## Session 23 (2026-12-11)
677 unit tests in 55 files (new: `tests/session23.test.ts`, the Flow Desk upgrade and the data palette). End-to-end **15/15 on the installer's build**. `node scripts/persist.mjs`: all five checks pass when run with `VELTRIX_PORT=47391`; without it, three fail only because the installed Veltrix was open and held the usual port, as the script's header warns. The installed copy had updated itself to 1.1.0. Checked by eye at 2x: the heatmap, the footprint at the number zoom, the chart legend and the Flow Desk.

## Session 22 (2026-12-11)
671 unit tests in 54 files. The interface redesign changed no behaviour; the end-to-end suite now finds the new-workspace and script buttons by their accessible names instead of their symbols. Checked by eye in the browser pane: Flow Desk, Order Flow, Options and Execution, the command palette and the footprint settings.

## Session 21 (2026-12-08)
671 unit tests in 54 files. End-to-end **15/15 on the installer's build** (Electron 45). `node scripts/persist.mjs`: saved data, workspace and window place survive a restart, and a second copy hands over to the first. The installed 1.0.0 found 1.0.1 on GitHub, downloaded it in about two seconds (only the changed parts), replaced itself on a click and kept its saved data; end-to-end 15/15 on the installed 1.0.0.

## Session 20 (2026-12-08)
668 unit tests in 53 files. End-to-end **15/15 on the packaged build** (the dev Electron run was not repeated). The suite found that heavy requests (24-hour tickers) starved while trade history loaded; the request limiter now serves in order, history last.

Live on BINANCEF:BTCUSDT in the browser pane: chart profiles by visible range, day, RTH, week and several days with naked POCs; CVD-divergence marks; event flags and a VWAP anchored from one; a VWAP snapped to a swing; TPO letters and sessions side by side; tick chart on both axes; candles over the heatmap; ladder buy with bracket, breakeven (refused while the position is at a loss), reverse and flatten in the simulated account; a script's alert; symbol, bar size and crosshair shared between two browser tabs.

## Session 19 (2026-12-08)
628 unit tests in 52 files; end-to-end **15/15 on the packaged build** (the dev Electron run was not repeated).

Live on BINANCEF:BTCUSDT in the browser pane: the three zoom levels; hover on the footprint and on the heatmap highlights the price in chart, footprint, ladder, profile and heatmap; a simulated buy limit placed by a click in the footprint's bid column appeared on chart, footprint and heatmap and was cancelled; heatmap settings, price zoom, panning and double-click reset; saved workspaces upgraded to the Flow Desk.
Render cost after 60 s: Flow Desk 21 % busy (heatmap 50 ms/s, footprint 30 ms/s), Order Flow 21 %. Not measured after longer runs.

## Session 18 (2026-12-08)
610 unit tests in 51 files; end-to-end **15/15 on both the dev Electron and the packaged build**. New checks: every panel type opens (50), the spreadsheet reads live prices, a script runs in its worker.

New suites: session18, markets, journal, gauge, fpStats, heatTools, levels, marketStats, lab, exits, drawMath, sheet, day, script. Every study not marked "repaints" is checked for look-ahead, and all for short, flat and volume-free data.

## 8-hour soak, run 4 (2026-12-08): completed
`node scripts/soak.mjs 480 --app <copy of the packaged build> --heavy`, session-17 build, Multibook workspace (4 live sessions), 01:03–09:03. The window ignored input; all 94 samples show the same workspace and no reload.

| | minute 5 | minute 82 | minute 480 | range from minute 82 on |
|---|---|---|---|---|
| Renderer private memory (MB) | 376 | 751 | 714 | 710–781, mean 736, trend −2.3 MB/h |
| Retained JS heap (MB, after GC) | 34 | 70 | 62 | 59–79, trend −0.2 MB/h |
| Main thread busy | – | 38 % | 32 % | 27–41 %, mean 33 % |
| Heatmap history (MB) | 3.8 | 58 | 50 | 47–68 (column cap reached by minute 77) |
| DOM nodes / listeners | 6,981 / 325 | 6,985 / 325 | 7,003 / 325 | flat |

Memory rises for about 80 minutes while the heatmap history fills, then stays level: no leak seen in this workspace. New trades arrived in every 5-minute sample (at least 13,000).
Not covered: other workspaces, runs over 8 hours, and data accuracy (the run counts trades; it does not check for short feed gaps). The window reported itself visible throughout, but that does not prove the screen was on.

## Session 17 (2026-12-07)
**Third 8-hour soak (session-16 build, Multibook): undisturbed for 71 of 480 minutes.** Between minutes 71 and 76 all sessions closed. It was not a crash: same renderer process, page not reloaded, and the window was on another workspace (Terminal), so it was most likely opened and used. Up to then: JS heap 33–55 MB, listeners constant at 313, main thread 25–29 % busy, heatmap history 58.5 MB (55,532 of at most 57,600 columns, so about to stop growing), renderer 384 → 581 MB. An uninterrupted run is still outstanding; the test window now says what it is in its title.

**Live checks** (dev build unless noted): log chart on daily candles; drawings (horizontal, trend, rectangle, Fibonacci, note, anchored VWAP), kept across reload and hidden on other instruments; linked crosshair 15 m ↔ 1 d; panning into the past, then changing interval; dragging a divider; DOM ×50 ticks: buy/sell limits and stops placed and one row cancelled without touching its neighbours; a simulated sell stop filled while no panel showed the instrument; execution log; heatmap pan/zoom with trade bubbles, gamma (mean brightness 336 / 212 / 100 at γ 0.2 / 0.6 / 2), BBO lines; footprint modes (same row: split 35.3 | 4.98, delta −30.3, volume 40.2); 20 s recording (403 events) replayed; backtest run saved and loaded; pop-out instrument change; venue share.

**End to end: 12/12 on dev Electron and on the packaged build.** New: the command palette (which a change made earlier in this session had crashed; found before commit) and renaming a workspace (which never worked in the desktop app). The news check now accepts any allow-listed feed, because CoinDesk answered 429 after repeated runs.

## Session 16 measurements (2026-12-07)
**Second 8-hour soak (2026-11-29, session-14 build): ended after 160 of 480 minutes.** The app's debug connection closed between 00:22 and 00:27. Windows logged no crash or restart, so the window was probably closed by hand; the harness then exited without saying so (fixed: it reports "ENDED EARLY" and still prints its summary). What the 160 minutes showed: retained JS heap 22 → 72 MB in 75 min, then 92–123 MB and flat for the last hour while trades rose from 0.49M to 1.26M; listeners constant at 312; DOM nodes 7,000–7,640. **Correction:** that heap figure left out typed arrays, so it understated memory — see D48. An uninterrupted 8-hour run is still outstanding.

**Hidden window** (`node scripts/background.mjs [--packaged]`, window minimised, 7 min):
| | ordinary timer (250 ms) | composite book |
|---|---|---|
| before | 4/s → 1/s → 1 per minute from minute 5 | 1 column per minute (soak data) |
| worker timer only (as in a browser) | 1 per minute | 9.8/s |
| worker + Electron switch | 4.0/s | 9.8–10.0/s |

**Render cost** (`render-cost.mjs --only <workspace> --at 60,300,900,1800`, single 10 s samples on live data, so they vary with the market):
| | before | after |
|---|---|---|
| Order Flow, 5 min | heatmap 252 ms/s, 65 % busy | heatmap 45 ms/s, 24 % busy |
| Order Flow, 15 min | heatmap 229 ms/s, 52 % busy | heatmap 48 ms/s, 24 % busy |
| Multibook, 5 min | composite heatmap 293 ms/s, 73 % busy | 70 ms/s, 34 % busy |
| Multibook, 15 min | composite heatmap 321 ms/s, 82 % busy | 112 ms/s, 55 % busy |
| Multibook, 30 min | not measured | 109 ms/s, 56 % busy |

The DOM ladder (20–50 ms/s) and footprint (6–22 ms/s) do not grow with time; they follow market activity.

**Memory** (`node scripts/memory.mjs <port>`, Multibook, about 17 min): renderer 700–750 MB private. Blink's heap takes about 300 MB of that, of which only 66 MB is live (the rest is Chromium's page pool); trade stores 150 MB (preallocated), JS heap about 120 MB, heatmap history 19 MB.

**Found while testing:** four copies of the app at once exceeded Binance's request limit (HTTP 429). One copy limits itself to half the allowance. The backfill discarded the 50,000 trades it already had and reported the error "undefined" (both fixed).

## Render cost, session 15 (2026-11-29)
`node scripts/render-cost.mjs [--packaged] [--only <workspace>] [--warm <s>] [--profile]` — desktop app, live data, window 1584×911.
- Shortly after start (25 s of data): Order Flow 17 %, Execution 16 %, Multibook 20 % main-thread busy; Options/Quant/Terminal 1–2 %.
- Order Flow after 6 minutes of data, before → after the heatmap fix (D46): heatmap 329 → 108 ms/s, main thread 44.6 → 20.2 % busy.
- How it was found: the second 8-hour soak reported 0.5–0.74 busy while its window was visible; the renderer had used 1,496 CPU-seconds in 37 minutes. Once the window was covered, Chromium stopped drawing (`document.hidden`, 0 frames/s) and busy fell to 0.03. A CPU profile with the window brought forward showed 90 % busy, 37 % in the heatmap draw.

## Live verification, session 14 (2026-11-29)
- Paper on live BINANCEF:BTCUSDT with resize on scale-out: long 0.02 with bracket → TP/SL 0.02; reduce-only sell 0.015 → both resized to 0.005 (logged `RESIZE`); flatten cancelled them.
- Order automation checkboxes toggle the engine and are saved.
- The first 8-hour soak was cut off at 105 min (the harness process ended with the Claude session). Samples: heap 30 → 53 MB in the first hour, then 83–112 MB from minute 70 while trades rose from 148k to 870k (four live sessions in a busy market); DOM nodes ~7,600 and listeners constant (394–440); main thread 2–10 % busy. Every per-trade structure is capped (trade store 1.5M/session, tape events 200k, flow events 2k, DOM windows by time), so this is expected to level off as the buffers fill. `soak.mjs` now forces a GC before each sample (retained heap only) and appends each row to the CSV as it goes; a second 8-hour run was started detached from the session.

## Live verification, session 13 (2026-11-29)
- Bookmap Large Trades Alert and Execution Pro read in Chrome.
- Paper on live BINANCEF:BTCUSDT: long 0.01 with a bracket stop 800 below, trailing 200 ticks after 1 tick → the stop followed the best price (59,088 → 59,879.8) and later closed the position; moves were logged once per tick, now merged into one line.
- Found while checking persistence: paper settings edits (fees, leverage, limits, automation) were only saved when the account traded — they now bump the account version; the edited trailing trigger was saved without a trade.
- ALRT large trades ≥ 1 BTC on Binance futures for 45 s: 8 tape and 8 trade alerts; over the last 22 minutes of stored trades, 1,095 of 5,600 same-timestamp groups had several fills.
- Soak: at minute ~30 the soak window's active workspace changed to a new "Blank" workspace with three panels (most likely by hand — the app did not reload, `performance.now()` was continuous); switched back to Multibook at minute 38.

## Live verification, session 12 (2026-11-29)
- Bookmap Tradermap Pro and Trading Statistics read in Chrome.
- TSTAT on the dev paper account: found a still-open 0.01 BTC long left by an earlier DOM test (the limit had filled before it was cancelled) — the stats were right; then a 3-second short showed MAE 6.40 and post-trade (+5 s) MAE 17.30. A 50-minute position first showed MAE 0.00 from a 20-minute history → fixed to "—" (D41).
- MBOL on live COINBASE:BTC-USD: 20 rows of orders/size/average with cancelled sizes from snapshot differences.
- An 8-hour heavy soak (packaged copy, Multibook workspace) was started; results are recorded when it completes.

## Soak test (`node scripts/soak.mjs 30 --packaged`, session 11, 2026-11-29)
Packaged app, default Order Flow workspace, live BINANCEF:BTCUSDT, 30 min, sampled every 30 s over CDP:
| Metric | Start | End | Note |
|---|---|---|---|
| JS heap used | 21.1 MB | 24.8 MB | oscillates 17–25 MB with GC; second-half trend +0.19 MB/min |
| DOM nodes | 7,921 | 7,645 | flat (±700 with panel re-renders) |
| Event listeners | 293 | 293 | constant — no listener leak |
| Main-thread busy | — | — | avg 0.07 s/s, max 0.62 (initial backfill) |
| Trade store / heatmap columns | 12,092 / 83 | 33,752 / 5,819 | bounded buffers (1.5 M trades, 14,400 columns ≈ 1 h at 250 ms) — their typed arrays live outside the JS heap |
Conclusion: no unbounded growth observed in 30 min; memory rises until the ring buffers are full, then plateaus by design. An 8-hour run is still on the roadmap.

## Live verification, session 11 (2026-11-29)
- Bookmap DOM Pro and Trade Impact read in Chrome. Trade Impact on live COINBASE:BTC-USD: 227 tapes grouped by taker id (101k resting orders indexed from the level-3 snapshot, large ≥ 1.59 BTC), icons drawn on the heatmap.
- DOM: VPS/VPB/VPD with a 200-tick range reset, ≥ 400 %-of-average depth highlight, theo price (footer + dashed line), click offset 2 t and single-click move (second click replaced the first order).
- Chart: channel drawn, alert created as two rules (top/bottom), endpoint drag refitted both, colour applied, Delete removed both rules.
- Data tables: DOM (35 rows, best bid/ask marked), footprint (latest bar), chart (30 bars + all study columns), heatmap (10-s summary), profile.

## Live verification, session 10 (2026-11-29)
- Bookmap Liquidity Marker and Outside Liquidity read in Chrome; heatmap markers (+20.2 / −12.4 …) inside the view after restricting the top N to visible rows (first attempt drew nothing — D38); Outside Liquidity ask 2,592 / bid 3,462 / Δ +870 at the right edge, "no book recorded" at the left.
- Chart: horizontal line drawn, selected, alert attached (rule created), dragged (line and alert moved to 59,247), deleted with the Delete key (rule removed — checked in localStorage; a test-time `import()` after hot reload returned a second module copy and showed stale state).
- Accessibility: 7 workspace tabs and 10 panel tabs exposed as ARIA tabs, ArrowRight moved selection and focus, panels are named regions, no unnamed buttons.

## Live verification, session 9 (2026-11-29)
- Bookmap knowledge base read in Chrome (Absorption, Sweeps, Liquidity Tracker, Stops & Icebergs).
- Heatmap Absorption/Sweeps markers on live BTC with automatic thresholds (absorption ≥ 2.78, sweeps ≥ 12.7 BTC on ≥ 3 levels in 1 s); Liquidity Tracker bid/ask/imbalance lines since connect.
- Chart: parallel channel fitted to the 10:00–12:00 drop, Gann fan from the low; Big Trades circles on the 1m chart.
- PORT optimisation of MW·VIDYA on BTC/ETH/SOL (25 runs), top row re-run from the table.
- Unit 194/194; E2E 10/10 on dev Electron and on the re-packaged build.

## Live verification, session 8 (2026-11-29)
- Swing profile on live BTC (0.15 % zig-zag): started at the last confirmed high, 7 peaks / 8 valleys at ±3 rows.
- Footprint developing POC/VA step lines; heatmap Big Trades (tiers 0.5/1/2/5/10 BTC, 250 ms aggregation) drawn by side and tier.
- Backtest Lab with "MW · Vortex" on 1,500 × 4h BTC: 132 trades, −37.8 % vs −14.8 % buy-and-hold (shown as is).
- `npm run package:zip` → 111 MB zip containing Veltrix.exe, dist and the Electron entry; E2E 10/10 on dev Electron and packaged build.

## Live verification, session 7 (2026-11-29)
- E2E suite extended to 10 checks (command line `MB ETH` → Binance+Bybit+OKX book; replay download of 5 min of BTC trades, +1m ×2, rewind, +1m ×2 → identical state); 10/10.
- Charts: P&F (X/O columns), Kagi (yang/yin), line break rendered on live BTC 5m candles.
- Heatmap cumulative depth column (staircase, in-view totals, bid share); DOM Power panel since connect; TPO poor low marked on a live 30-min profile.
- Portfolio backtest BTC:2/ETH:1/SOL:1, 1,500 × 4h, monthly rebalance: correlation matrix ρ(BTC,ETH)=0.48; found and fixed the rebalancing-transfer attribution bug (D30).

## Live verification, session 6 (2026-11-29)
- Split profiles: five 5-minute BTC profiles with their own POCs; click + shift-click merged three into one composite (⊕), "unmerge all" restored them.
- Tick walk-forward (4 folds, 30 min of BTC trades) ran in `tbtWorker`; longest main-thread stall during the job 68 ms.
- Footprint "Separate diagonal %" colouring renders bid/ask halves independently; Stop Spotter rule inputs in the toolbar.

## Performance (dev machine, 2026-11-29)
| Benchmark | Result | Floor asserted |
|---|---|---|
| MarketSession ingest, 200k mixed trades + depth diffs | ≈63k events/s | > 20k/s |
| Footprint rebuild, 500k trades + imbalance/zone analysis | ≈19 ms | < 3 s |
| Volume profile, 500k trades | ≈11 ms | < 1 s |
| Heatmap sample, 2,000-level book | ≈32 µs/column | < 1 ms |

## Not yet covered
Pixel comparison of what panels draw (the end-to-end suite checks that they render without errors), and other operating systems than Windows.
