# Changelog

What changed in each version of Veltrix, newest first. Installers start with version 1.0.0; earlier versions are source only.

The work was published in December 2026 with its history split into small steps. Dates are those on which the work was saved.

## 1.3.0 (2026-12-12): More free data, combined

- Six more live venues with full order books and trades: Kraken (checksum-verified), Bitstamp, Bitfinex, Upbit, Hyperliquid and Bitget. Every order-flow panel works on them
- Venue Lens (XVEN): one asset on eleven venues in USD — premium against a spot composite, spread, depth within 0.5 %, taker flow and delta, spot against perpetual delta, perpetual basis, Coinbase and Korea premiums, and which venue moves first. Premium history tab
- Market Context (CTX): Fear & Greed, crypto market cap and dominance, stablecoin supply, Bitcoin fees and hashrate, S&P 500, Nasdaq 100, dollar index, gold, 10-year yield, VIX and IBIT with their correlation to BTC, and the US Treasury curve
- Funding, open interest and basis on nine venues; liquidations from Binance, OKX and Bitfinex in one feed; exchange volumes from twelve venues
- Spot Multibook now sums five USD books; Bitget joins the perpetual Multibook
- A local relay in the app reads the few public sources that browsers may not read directly (allow-listed hosts only)

## 1.2.0 (2026-12-11): Calmer charts, heatmap and footprint

- Heatmap: ordinary resting liquidity now sinks into the background in dark slate, so only the largest sizes light up in amber and cream
- Footprint: the liquidity behind the bars is fainter at the number zoom and no longer draws seams; stacked-imbalance zones are soft bands with a solid left edge instead of boxes
- Anomaly colours (stacked imbalances, absorption, icebergs, outsized trades) are still brighter than ordinary buying and selling, but no longer neon; stray neon pinks, magentas and cyans are gone
- Buy green and sell red are a balanced pair, and the green no longer looks like the teal accent
- Chart legend: muted labels, values in text colour, only the change and delta in green or red, each line on a plate so it reads over candles
- Study lines start with amber; teal comes last, so a study never looks like a selection
- Bold numbers on charts are drawn in the mono font's real medium weight instead of a smeared imitation bold
- Flow Desk: the context chart and the tape are wider and the heatmap taller. A Flow Desk whose dividers you never moved gets the new proportions; one you arranged stays as it is

## 1.1.0 (2026-12-11): A quieter interface

- New interface type, IBM Plex Sans; numbers stay in JetBrains Mono
- Teal is kept for focus, selection and the main action; colour belongs to the charts, heatmap and tape
- Data sources show as a coloured dot and a word (live, recon, calc, est, sim) instead of boxed labels
- Line icons replace the emoji and symbol characters on buttons
- Roomier toolbars, tabs and panel frames, hairline borders, one spacing and type scale
- Labels in sentence case; neutral checkboxes and toggles
- The command line, the command palette and the welcome note say less

## 1.0.1 (2026-12-08): Small corrections

- The search button shows the Windows shortcut, Ctrl K
- Every release is installed and started on a clean Windows before it is published

## 1.0.0 (2026-12-08): Installer and automatic updates

- Current Electron, and the tools to build an installer
- Icon for the program and the desktop
- Desktop app remembers everything: one fixed local address
- Automatic updates
- Version and updates in the status bar
- Windows installer
- Test that saved data survives a restart
- Test scripts leave the installed copy alone
- Build and publish releases on GitHub
- Screenshot

## 0.33.0 (2026-12-08): The order-flow checklist

- History of the best bid and ask
- Receive and record the best bid and ask
- Exchange requests are served in order
- Panel: every trade against bid and ask
- Tape: trades above the ask or below the bid
- Volume profiles by session, naked POCs, TPO from candles
- Candles shared by all panels
- Profile panel: sessions side by side
- VWAP by week, month and US session to three deviations
- Chart: profiles, news flags and VWAPs anchored on them
- Divergences between price and cumulative delta
- Footprint: exact unfinished auctions, zones, delta candles
- Candles over the heatmap
- Ladder: order buttons and bid/ask balance
- Alerts on divergences, more replay speeds
- Windows share instrument, bar size and crosshair
- Scripts: alerts, recent trades and the book as arrays
- Styles for the new controls
- Tests for the checklist
- End-to-end tests say what the spreadsheet shows

## 0.32.0 (2026-12-08): New look: heatmap, footprint and Flow Desk

- Charcoal theme, colour only for what stands out
- One-row toolbars and shared controls
- Detail follows the zoom
- Where price is: session profile, VWAP and key levels
- Draw the context and the numbers of the footprint
- Footprint panel rebuilt, with the order book on its axis
- Logarithmic heatmap colours
- Walls: the largest resting orders with their age
- Heatmap panel rebuilt
- Ladder in the new look
- Chart and profile highlight the price under the pointer
- Order-flow panels in the new look
- Quant and options panels in the new look
- All other panels in the new look
- Flow Desk workspace
- Tests for the new heatmap and footprint

## 0.31.3 (2026-12-08): Documents brought up to date

- Documents brought up to date

## 0.31.2 (2026-12-08): Wider end-to-end tests

- End-to-end tests open every panel

## 0.31.1 (2026-12-08): Research completed

- Research: read what was still open

## 0.31.0 (2026-12-08): Scripts

- Scripts in JavaScript on live trades, book and bars
- Scripts run in a sandbox
- Connect scripts to the market and the simulated account
- Panel: scripts
- Lines and marks of scripts on chart and heatmap

## 0.30.0 (2026-12-08): Spreadsheet with live prices

- Spreadsheet engine
- Live market formulas
- Panel: spreadsheet
- Journal: overview of the day
- Reminders before economic releases

## 0.29.0 (2026-12-08): Nearly forty drawing tools

- Geometry of the drawing tools
- 29 more drawing tools
- Chart: snapping and a list of drawings

## 0.28.0 (2026-12-08): Trading from the chart, exit strategies

- Trailing, chasing and if-touched orders
- Exit strategies sized from risk
- Simulated trading from chart, heatmap and ladder
- Alerts that speak or place simulated orders
- Forms for the new orders and alerts

## 0.27.0 (2026-12-08): Volatility and portfolio lab

- Volatility cone and the distribution options imply
- Pairs and cointegration
- Volatility forecasts with GARCH
- Portfolio weights
- Event studies
- Panels: pairs, forecasts, weights, event studies
- Panels: option calculator and volatility cone

## 0.26.0 (2026-12-08): Important levels, market statistics

- Important levels and where they meet
- Chart shows important levels
- Market statistics by trade size
- Panel: market statistics

## 0.25.0 (2026-12-08): Heatmap tools

- Anchored VWAPs, a second instrument and an events list
- Heatmap colour and depth controls
- Heatmap panel: the new tools

## 0.24.0 (2026-12-08): Footprint statistics and bar types

- 62 statistics per bar
- More bar types and Renko rules
- Footprint panel: statistics and markers

## 0.23.0 (2026-12-08): Trade journal and speed gauges

- Speed gauges
- Trade journal: playbook, what-if rules, import of fills
- Panel: trade journal with calendar

## 0.22.0 (2026-12-08): 140 studies, pattern scanner, market screens

- More than 140 studies
- Harmonic, Elliott and candlestick patterns
- Chart: patterns and endless scrolling into the past
- Panel: market scanner
- Seasonality
- Data for market screens and the economic calendar
- Panels: seven market screens
- Save any panel as an image or table

## 0.21.2 (2026-12-08): Eight-hour endurance test passed

- Docs: the eight-hour test found no memory leak

## 0.21.1 (2026-12-08): Undisturbed endurance tests

- Endurance test ignores input and records the workspace

## 0.21.0 (2026-12-07): Every feature reviewed, more than twenty bugs fixed

- Logarithmic charts draw correctly
- Ladder: clicks hit the right price in grouped rows
- Stops and alerts work without an open panel
- Reconnect without gaps
- Recorder: no lost or doubled trades
- Text prompts that work in the desktop app
- Saved backtest runs and CSV export
- Workspaces and commands keep the right instruments
- Correct funding intervals
- Smaller corrections in panels
- Regression tests for the corrections
- Two more end-to-end tests

## 0.20.0 (2026-12-07): Full speed in the background, a lighter heatmap

- Timers that keep time while the window is hidden
- Test of the hidden window
- Heatmap history takes a tenth of the memory
- Heatmap image grows column by column
- Trade bubbles grow trade by trade
- Heatmap panel draws only what is new
- Wait when an exchange says "too many requests"
- Scripts to measure memory and drawing

## 0.19.0 (2026-11-29): Cheaper drawing

- Measure what each panel costs to draw
- Heatmap: draw the image only when it changed
- Best levels of the book without sorting all of it
- Derivatives statistics with tests
- Tests for profile periods

## 0.18.0 (2026-11-29): Simulated orders made exact

- Reduce-only and brackets hold on partial fills
- Options for scaling out and partial fills
- Tests that alerts reach the user
- Endurance test: collect garbage before measuring

## 0.17.0 (2026-11-29): Order automation, large-trade alerts

- Simulated orders: breakeven, trailing stop, cancel when flat
- Alerts on large trades
- Forms for order automation and large trades
- Imported workspaces are checked
- Volatility regime

## 0.16.0 (2026-11-29): Trading statistics, market-by-order lens

- Trading statistics
- Market-by-order lens with the cancelled book
- Tests for features that had none
- Endurance test over hours

## 0.15.2 (2026-11-29): First endurance test

- Docs: results of the 30-minute endurance test

## 0.15.1 (2026-11-29): Ladder clicks

- Ladder: click offset, move an order with one click

## 0.15.0 (2026-11-29): Trade impact, ladder tools, data tables

- Trade impact from Coinbase order ids
- Heatmap shows trade impact
- Ladder: split profile, place in queue, theoretical price
- Drawings: handles, colours and alerts on channels
- Every canvas panel can be read as a table
- Endurance test

## 0.14.1 (2026-11-29): Accessibility

- Keyboard and screen-reader support

## 0.14.0 (2026-11-29): Liquidity markers, editable drawings, more alerts

- Liquidity markers and liquidity outside the view
- Heatmap shows them
- Drawings can be moved and edited
- Alerts on drawn lines and on bursts of trading

## 0.13.0 (2026-11-29): Absorption, sweeps, drawing tools

- Absorption, sweeps, liquidity tracker, stops and icebergs
- Heatmap shows absorption and sweeps
- Panel: liquidity tracker
- Chart drawing tools: channels, Fibonacci, Gann, notes
- Big trades on the footprint
- Portfolio optimisation
- Window icon

## 0.12.1 (2026-11-29): End-to-end tests pick the right build

- End-to-end tests pick the build folder, not the zip

## 0.12.0 (2026-11-29): Swing profiles, ten strategies, replay controls

- Swing profiles, peaks and valleys
- Big trades in tiers
- Developing POC and value area
- Ten published MotiveWave strategies
- Replay: jump by trades, skip empty periods
- Zip of the portable build

## 0.11.1 (2026-11-29): End-to-end tests without window focus

- End-to-end tests no longer depend on window focus

## 0.11.0 (2026-11-29): More chart types, portfolio backtests

- Point and figure, Kagi and line-break charts
- Cumulative depth on the heatmap
- Poor highs and lows, profiles by bid, ask and delta
- Panel: DOM power
- Portfolio backtests
- End-to-end tests: command line and replay

## 0.10.0 (2026-11-29): All footprint colours, split profiles, end-to-end tests

- All twenty footprint colouring methods
- Split and merged profiles
- Tick backtests in the background
- End-to-end tests on the real desktop app

## 0.9.0 (2026-11-29): Several windows, spot Multibook, portable build

- Windows share their market connections
- Multibook for spot markets
- Panels show spot Multibooks
- Portable desktop build
- Footprint: pullback column
- Dynamic POC, divergences, rejections and stops
- Footprint panel shows them
- Walk-forward tests on trades

## 0.8.0 (2026-11-29): Iceberg refills, limit entries in backtests

- Detect icebergs by their refills
- Anchored volume profile
- Limit entries in tick backtests
- Performance benchmarks

## 0.7.0 (2026-11-29): Ladder and footprint details

- Ladder engine: snapshots, power meters, last trades
- Ladder panel: new columns, timed clearing of trades
- Footprint engine: commitment of traders, delta POC, clusters
- Footprint panel: imbalance zones and unfinished-auction lines

## 0.6.0 (2026-11-29): Desktop app

- Desktop app with Electron
- News feeds shared by the dev server and the desktop app

## 0.5.0 (2026-11-29): Known orders, footprint colours, summary tape

- Coinbase: fills of orders seen resting
- Stop runs
- Summary tape: one row per price move
- Footprint colouring methods
- Anchored VWAP on the chart
- Parameter search in the background
- Parameter sweeps for tick backtests

## 0.4.0 (2026-11-29): Backtests on individual trades

- Backtests on individual trades
- Panel: tick backtests
- Tests for the venues and Multibook

## 0.3.0 (2026-11-29): Bybit, OKX, Coinbase and Multibook

- One interface for every venue
- Bybit, OKX and Coinbase
- Multibook: one order book from several venues
- Number of orders at each price, largest order on Coinbase
- Pick instruments from any venue
- Chart, tape and quant panels work on every venue

## 0.2.1 (2026-11-29): Documentation

- Generate the feature registry from code
- Replay workspace
- Docs: architecture, decisions and data sources
- Docs: specification and plan
- Docs: README, testing and limitations

## 0.2.0 (2026-11-29): Live data and the first 26 panels

- WebSockets that reconnect, REST with rate limits
- Register where every number comes from
- Binance spot and futures
- Deribit options
- Funding and open interest across exchanges
- News feeds
- Order book: follow the rule for the first futures update
- Engines can be reset for replays
- Market sessions: one connection per instrument
- Record live trades and order books
- Replay that always gives the same result
- Alerts
- Simulated account that is remembered
- Dark theme
- Canvas drawing, shared components and hooks
- Panel: chart
- Panel: DOM ladder
- Panel: footprint
- Panel: liquidity heatmap
- Panels: option chain, surface, dealer exposure, flow
- Panel: order-flow dashboard
- Panel: volume profile and TPO
- Panels: statistics, correlation, backtests, formulas
- Panel: time and sales
- Panels: market monitor, screener, news, derivatives
- Panels: paper trading, replay, alerts, diagnostics, help
- List of features and their state
- Workspaces and link groups
- Command line
- Application window with dockable panels
- Start configuration for the dev server

## 0.1.0 (2026-11-29): Research and calculation core

- Set up the project: Vite, TypeScript and Vitest
- Research: Bookmap
- Research: Sierra Chart
- Research: Jigsaw daytradr
- Research: DeepCharts
- Research: MotiveWave
- Research: public functions of the Bloomberg Terminal
- Research: free market data and open questions
- Core types, event emitter and number formats
- Order book that stays in step with the exchange
- Trade store
- Footprint bars: bid and ask volume, delta, imbalances
- Ladder engine: depth, pulling and stacking
- Tape engine: reconstructed orders and pace
- Heatmap history of the order book
- Order-flow events: icebergs, sweeps, absorption
- Volume profile and market profile
- Tests for the order-flow engines
- Indicators
- VFL, a formula language for studies
- Option pricing and Greeks
- Options analytics: volatility surface, dealer exposure, max pain
- Simulated trading engine
- Statistics for returns and risk
- Event-driven backtester and first strategies
- Parameter search and walk-forward tests
