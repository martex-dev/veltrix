# Feature Registry

_Generated 2026-12-12 from `src/registry/features.ts` — do not edit by hand; run `npm run registry`._

Status semantics: **Verified** = exercised in the running app against live exchange data and covered by tests where applicable · **Tested** = engine covered by automated tests and wired into the UI · **Implemented** = works in the UI without a dedicated automated test · **Planned/Researched** = not built · **Blocked** = requires data that is not freely available.

| Status | Count |
|---|---|
| Verified | 171 |
| Tested | 98 |
| Implemented | 2 |
| Researched | 1 |
| Blocked by external limitation | 2 |
| **Total** | **274** |

## Heatmap

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F001 | Liquidity heatmap (order-book history) | Verified | HM panel · engines/heatmap.ts | L2 depth (live) | XL | engines.test.ts › Heatmap | History only from connect / recordings — no free historical L2 exists; region before is shown hatched "not recorded". |
| F002 | Upper/lower cut-off (percentile, adaptive) | Tested | HM › cut | calculated | M | heatRaster.test.ts |  |
| F003 | Contrast / gamma control | Verified | HM › γ | calculated | S |  |  |
| F004 | Colour maps (Veltrix, thermal, ocean, greyscale) | Tested | HM › palette | calculated | S | coverage.test.ts › heatmap colour maps |  |
| F005 | Volume dots / bubbles with clustering | Verified | HM › trades | trades | M |  |  |
| F006 | Volume bars strip (buy/sell) | Tested | HM bottom strip | trades | S | tradeBubbles.test.ts |  |
| F007 | BBO lines | Verified | HM | L2 | S |  |  |
| F008 | Current order book (COB) column | Verified | HM › COB | L2 | S |  |  |
| F009 | Time & price zoom, pan, auto-recentre, follow | Verified | HM | — | M |  |  |
| F010 | Crosshair data tooltip (resting size at cursor) | Verified | HM | L2 | S |  |  |
| F011 | Aggregated / cumulative depth view | Verified | HM › COB › cum | L2 | S |  |  |
| F012 | Multibook (cross-exchange aggregated book) | Verified | AGG:<base> · MB · WS:MULTIBOOK · data/aggregate.ts | L2 multi-venue | L |  |  |
| F013 | Large Lot Tracker (largest single order) | Verified | DOM › MaxOrd (Coinbase MBO snapshot) | MBO | M |  | Coinbase only, via polled REST level-3 snapshots (every 20 s); Binance/Bybit/OKX publish MBP only. |
| F162 | Spot Multibook with explicit USDT→USD conversion | Verified | AGGS:<base> · MBS · OF dashboard rate & residual basis | L2 multi-venue | M | venues.test.ts › spot composite | Coinbase level2_batch is top-50 only; venues' implied rate differs from the quoted one by ~1 bp, so the composite may cross. |
| F178 | Big Trades (aggregation window, size tiers) | Verified | HM › bubbles: Big Trades · agg ms · tiers | trades | S | engines.test.ts › Big Trades |  |
| F179 | Depth history: max or last quantity per column | Tested | HM › last | L2 | S | heatRaster.test.ts |  |
| F192 | Liquidity Marker (Bookmap): size changes within 5 s | Verified | HM › liq marks · top · ≥ · BBO± | L2 | M | bookmapAddons.test.ts › Liquidity Marker |  |
| F193 | Max Liquidity Levels (Bookmap) | Tested | HM › max liq N | L2 | S | bookmapAddons.test.ts › max liquidity levels |  |
| F194 | Outside Liquidity (Bookmap) | Verified | HM › outside | L2 | S | bookmapAddons.test.ts › outside liquidity | Within the recorded ±3 % band. |
| F243 | Anchored VWAPs on the heatmap | Verified | HM › settings | trades | M | heatTools.test.ts |  |
| F244 | Correlation tracker: second instrument over the heatmap | Verified | HM › settings › second instrument | L2 | M | heatTools.test.ts |  |
| F245 | Events list of a dragged box | Verified | HM › events | L2 + trades | M | heatTools.test.ts | Book changes are net per sample (a few hundred ms). |
| F246 | Absolute and lower cut-off, smoothing, depth limit, aggregated depth | Tested | HM › settings | L2 | M | heatTools.test.ts |  |
| F256 | Walls: the largest resting orders labelled with size and age | Verified | HM › Walls | L2 | M | session19.test.ts | Age counts from the recording, not from when the order was placed. |
| F257 | Logarithmic colours with a size scale, decluttered event marks, hover read-out | Verified | HM | L2 | M | session19.test.ts |  |
| F265 | Candles over the heatmap | Verified | HM › Candles | trades + L2 | S | session20.test.ts |  |

## Footprint

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F014 | Bid × Ask footprint | Verified | FP › Bid×Ask | trades | L | footprint.test.ts |  |
| F015 | Delta, volume, split-profile and profile display modes | Verified | FP › mode | trades | M |  |  |
| F016 | Bar types: time, tick, volume, range, range met, three kinds of Renko, price changes, delta, reversal | Tested | FP › bar type · engines/footprint.ts | trades | L | footprint.test.ts, fpStats.test.ts |  |
| F017 | Price grouping (ticks per row, auto) | Tested | FP › rows×tick | trades | S |  |  |
| F018 | Diagonal & horizontal imbalances (ratio, min volume, zeros-as-ones) | Tested | FP › imb/diag/min | calculated | M | footprint.test.ts |  |
| F019 | Stacked imbalance zones | Tested | FP › stack | calculated | S |  |  |
| F020 | Unfinished auctions | Tested | FP "UA" | calculated | S | session20.test.ts |  |
| F021 | POC per bar & value area | Tested | FP | calculated | S |  |  |
| F022 | Naked POC lines | Tested | FP › nPOC | calculated | S |  |  |
| F023 | Absorption / exhaustion / delta-divergence signals | Tested | FP › signals | estimated | M |  | Heuristics, not observations. |
| F024 | Per-bar statistics (volume, delta, delta%, CVD, max/min Δ, trades, duration) | Tested | FP › stats | calculated | M |  |  |
| F025 | Trade-size filter | Tested | FP › size≥ | trades | S |  |  |
| F026 | Historical footprint from backfilled trades | Verified | session backfill | historical trades | M |  |  |
| F027 | Pullback column / historical pullback delta | Verified | FP › pullback (column after the last bar) · COT H/L | trades | M | footprint.test.ts › pullback column |  |
| F028 | Sierra-style colouring methods (all 20 + delta) | Tested | FP › bg: · thr (actual methods) | calculated | M | fpColors.test.ts | Sierra publishes names, not formulas; gradient steps differ. |
| F152 | COT High / COT Low, Δ trades, volume per second stats | Tested | FP › stats | trades | S | footprint.test.ts |  |
| F153 | Delta POC per bar | Tested | FP › ΔPOC | trades | S | footprint.test.ts |  |
| F154 | Volume clusters | Verified | FP › cluster≥ | trades | S |  |  |
| F155 | Imbalance zones: fresh vs triggered (Imbalance Tracker) | Tested | FP stacked zones | trades | S | footprint.test.ts |  |
| F156 | Unfinished-auction extension lines | Tested | FP › UA lines | trades | S | footprint.test.ts |  |
| F163 | Dynamic POC with ±% envelopes | Tested | FP › dPOC N | trades | S | deepIndicators.test.ts |  |
| F177 | Developing POC / value area | Verified | FP › devVA | trades | S | engines.test.ts › developing POC / VA |  |
| F241 | 62 per-bar statistics (Sierra Calculated Values, Deep Stats) | Tested | FP › stats | trades | L | fpStats.test.ts |  |
| F242 | Auction gaps, volume swings, two-sided delta, delta % highlight | Tested | FP | trades | M | fpStats.test.ts | Thresholds of the swing marks are Veltrix’s. |
| F253 | Semantic zoom: macro, structure, micro | Verified | FP › Macro / Structure / Micro | trades | M | session19.test.ts |  |
| F254 | Location context behind the bars: session profile, VWAP bands, key levels, liquidity | Verified | FP › Profile, VWAP, Heatmap | 1-minute candles + L2 | M | session19.test.ts | Profile and VWAP come from one-minute candles, so they are approximate. |
| F255 | Order book on the price axis with one-click SIM orders and 1×–10× row grouping | Verified | FP › DOM, Trade | L2 + trades | L |  |  |

## DOM

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F029 | Price ladder with bid/ask depth & depth bars | Verified | DOM | L2 | L |  |  |
| F030 | Pulling / stacking (rolling window, net of executions) | Verified | DOM › P/S | L2 + trades | M | engines.test.ts › DomEngine | Trade/depth stream ordering is not guaranteed → compensation approximate within 100 ms. |
| F031 | Current traded at bid/ask (since price arrived) | Tested | DOM › CurB/CurA | trades | S |  |  |
| F032 | Recent traded volume (timeout) | Tested | DOM › RecB/RecA | trades | S |  |  |
| F033 | Session volume at price & delta column, VP column | Tested | DOM | trades | S | engines.test.ts › DOM |  |
| F034 | Configurable columns & ladder compression | Verified | DOM › columns / ×tick | — | M | session17.test.ts › DOM clicks |  |
| F035 | Click-to-trade (limit/stop by side), cancel at price | Verified | DOM | simulated | M | session17.test.ts › DOM clicks |  |
| F036 | Depth totals, spread, OBI, net pull/stack footer | Verified | DOM footer | calculated | S | session17.test.ts › DOM pulling |  |
| F037 | Number of orders per level | Verified | DOM › #Ord (OKX live; Coinbase MBO snapshot) | order counts | S |  |  |
| F038 | Queue position estimate for working orders | Tested | PAPER › Orders › queue ahead | simulated | M |  |  |
| F147 | Snapshot column / Quotes Delta (change since the inside last moved) | Verified | DOM › SnapB / SnapA | L2 + trades | M | engines.test.ts › DomEngine |  |
| F148 | Power meters: Trades, Depth, Snapshot | Verified | DOM footer | L2 + trades | M | engines.test.ts › DomEngine |  |
| F149 | LTQ (last traded quantity) column | Verified | DOM › LTQ | trades | S | engines.test.ts › DomEngine |  |
| F150 | Trades-per-price column (Bookmap STC) | Tested | DOM › #Tr | trades | S |  |  |
| F151 | Clear Trades Timer & clear current trades (all / above / below) | Tested | DOM toolbar ⌫ ⌫↑ ⌫↓ · columns › clear ms | trades | S | engines.test.ts › DomEngine |  |
| F200 | DOM Pro split profile VPS / VPB / VPD with range reset | Verified | DOM › columns vps vpb vpd · range N t | trades | S | engines.test.ts › range-reset split profile |  |
| F201 | Depth highlight ≥ % of average visible depth | Verified | DOM › hl% | L2 | S |  |  |
| F202 | Position in queue (PIQ) for simulated limit orders | Tested | DOM › column piq | L2 + trades | S | engines.test.ts › paper limit queue model | MBP: cancellations ahead are not visible. |
| F206 | Theo (breakeven) price of the simulated position | Tested | DOM footer · dashed line | paper | S | engines.test.ts › paper theo price |  |
| F207 | Click offset and single-click move (simulated orders) | Verified | DOM › off N t · 1-click move | paper | S |  |  |
| F261 | Order buttons on the ladder: market, breakeven, flatten, reverse, cancel, OCO bracket | Verified | DOM › trade bar | simulated | M | session20.test.ts | Simulated account only. |
| F262 | Balance of resting bids and asks over the top N levels | Verified | DOM › balance bar | L2 | S | session20.test.ts |  |

## Tape

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F039 | Time & sales with filters (size range, side) | Verified | QR | trades | S |  |  |
| F040 | Reconstructed tape (merge fills of one taker order) | Verified | QR › reconstruct | reconstructed | M | engines.test.ts › TapeEngine |  |
| F041 | Block / large trade highlight (auto percentile) | Tested | QR › block | trades | S | session13.test.ts › block / large trade highlight threshold |  |
| F042 | Pace of tape & market balance | Verified | QR header · OF panel | calculated | M |  |  |
| F043 | Summary tape (one row per price move) | Verified | QR › Summary | trades | S | engines.test.ts › Summary tape | Rows by traded-price change (Jigsaw uses inside bid/ask area changes). |
| F141 | Venue-tagged multi-venue tape | Verified | QR on AGG: | trades | S |  |  |
| F264 | Trades above the ask or below the bid | Verified | QR › At | trades + best quotes | S | session20.test.ts |  |

## Order-flow analytics

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F044 | CVD (cumulative volume delta) | Verified | OF · GP study · FP stats | trades / klines | M |  |  |
| F045 | Order-book imbalance (distance-weighted) | Verified | OF · DOM | L2 | S |  |  |
| F046 | Near / far liquidity sentiment | Tested | OF | L2 | S | coverage.test.ts › near / far liquidity sentiment |  |
| F047 | Volatility regime meter | Tested | OF | trades | S | session13.test.ts › volatility regime |  |
| F048 | Large trade & sweep detection | Verified | OF events · HM markers · ALRT | trades | M |  |  |
| F049 | Iceberg candidates (MBP heuristic) | Tested | OF events · HM ◇ | estimated | M |  | Heuristic; true iceberg detection needs MBO. |
| F050 | Liquidity pulled / added events | Tested | OF events · HM ✕ | L2 + trades | M | coverage.test.ts › liquidity pulled / added events |  |
| F051 | Stop-run detection | Tested | OF events · HM » · ALRT | trades | M | engines.test.ts › Stop-run heuristic |  |
| F140 | Venue liquidity share (Multibook) | Verified | OF dashboard on AGG: | L2 multi-venue | S | session17.test.ts › venue share |  |
| F143 | Large known-order consumption (order-level, Coinbase) | Tested | OF events · HM ◆ · ALRT | L3 snapshot + matches | M | venues.test.ts | Only orders present in the last snapshot are known; needs MBO polling on. |
| F157 | Iceberg refill heuristic (Bookmap Resistance-style) | Tested | OF events · HM ◇ | L2 + trades | M | engines.test.ts › Iceberg refill heuristic | Market-maker re-quoting produces the same pattern; heuristic. |
| F164 | Divergence Detector (volume / delta at zig-zag swing breaks) | Tested | FP › div · zz rows | trades | M | deepIndicators.test.ts | Heuristic; DeepCharts' exact rules are not published. |
| F165 | Stop Spotter (threshold rule set) | Tested | FP › stops · Δ% vol ×prev body imbs | trades | S | deepIndicators.test.ts | Heuristic. |
| F166 | Imbalance Rejector | Tested | FP › rejector | trades | S | deepIndicators.test.ts | Heuristic. |
| F171 | DOM Power (bid vs ask resting size history) | Verified | DOMP | L2 | S | engines.test.ts › DOM Power |  |
| F184 | Absorption indicator (Bookmap) | Verified | HM › absorb · win · A≥ · σ× | trades | M | bookmapAddons.test.ts |  |
| F185 | Sweeps indicator (Bookmap) | Verified | HM › sweeps · S≥ · lv | trades | M | bookmapAddons.test.ts |  |
| F186 | Liquidity Tracker (Bookmap) | Verified | DOMP › Liquidity Tracker | L2 | M | bookmapAddons.test.ts | Order-size filter needs MBO (not available on crypto MBP feeds). |
| F187 | Stops & Icebergs accumulation sub-chart (Bookmap) | Tested | DOMP › Stops & Icebergs | L2 + trades | M | bookmapAddons.test.ts | Events are heuristics on MBP data (Bookmap uses MBO). |
| F199 | Trade Impact (Bookmap) on order-level data | Verified | HM › impact (Coinbase) | trades + L3 (Coinbase) | M | bookmapAddons.test.ts › Trade Impact | Coinbase only (the only free venue with order ids); large-order classes need DOM › MBO polling; orders placed after the last snapshot are unknown. |
| F209 | MBO Lens (Bookmap Tradermap Pro): order-level filters and transforms | Verified | MBOL (Coinbase) | L3 snapshots (Coinbase) | M | mboLens.test.ts | Coinbase only; cancellations are known at snapshot resolution (20 s); no streaming MBO without authentication. |
| F239 | Speed gauges | Verified | GAUGE | live | M | gauge.test.ts | Full scale is the 99th percentile of the last minutes. |
| F240 | Market statistics by trade size | Verified | MSTAT | trades | M | marketStats.test.ts |  |
| F263 | CVD divergences with alerts | Verified | FP › CVD · GP › patterns · ALRT | trades | M | session20.test.ts | Confirmed a few bars after the swing, never earlier. |
| F269 | Venue Lens: one asset on eleven venues in USD (XVEN) | Verified | XVEN | calculated from live books and trades | L | session24.test.ts | Counts from when the panel opens; Upbit converted at the ECB daily USD-KRW fix. |
| F270 | Coinbase and Korea premium history | Verified | XVEN › Premium history | Coinbase, Binance, Upbit candles + ECB | M | session24.test.ts |  |

## Profiles

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F052 | Volume profile with POC / VAH / VAL | Tested | VAP | trades | M | engines.test.ts |  |
| F053 | Delta profile | Tested | VAP › Delta | trades | S | profileWindows.test.ts › delta per row |  |
| F054 | HVN / LVN (peaks & valleys) | Tested | VAP | calculated | S | coverage.test.ts › HVN / LVN detection |  |
| F055 | TPO market profile (letters, IB, single prints, VA by time) | Verified | VAP › TPO | trades or candles | M | session20.test.ts |  |
| F056 | VWAP by day, week, month or US session with ±1, ±2, ±3σ bands | Verified | OF · GP VWAP | calculated | S | session20.test.ts |  |
| F057 | Anchored VWAP from a swing or an event, ±1σ/±2σ/±3σ | Verified | GP › AVWAP tool · GP › events | calculated | S |  | The calendar feed covers the current week; news only what the feeds still list. |
| F058 | Anchored volume profile | Tested | VAP › Anchored | trades | S | profileWindows.test.ts › anchored window |  |
| F059 | Split / merged (composite) profiles | Verified | VAP › Split · click + shift-click to merge, click ⊕ to split | trades | M | engines.test.ts › split / merged profile segments |  |
| F172 | TPO poor high / poor low and initial-balance extensions | Verified | VAP › TPO › poor/IB ext | trades | S | engines.test.ts › Sierra TPO / VbP extras |  |
| F173 | Volume-by-price calculation types (total / bid / ask / delta) and mean ± σ bands | Tested | VAP › Volume/Bid/Ask/Delta · σ | trades | S | engines.test.ts › Sierra TPO / VbP extras |  |
| F174 | Peaks & valleys with sensitivity | Tested | VAP › P/V± rows | trades | S | engines.test.ts › Sierra VbP peaks/valleys |  |
| F175 | Swing (zig-zag) profiles | Verified | VAP › Swing · zz % | trades | S | engines.test.ts › swing start |  |
| F176 | Volume-based profile periods (specified volume per profile) | Tested | VAP › Split › by volume | trades | S | engines.test.ts › volume segments |  |
| F260 | Chart profiles by visible range, UTC day, RTH, ETH, week or several days, with naked POCs | Verified | GP › profile | candles | L | session20.test.ts | Volume of each candle is spread over its range: an estimate. RTH is 09:30–16:00 New York, without US holidays. |

## Charts

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F060 | Candles / OHLC / line / area / Heikin-Ashi / close-Renko | Verified | GP | klines | M |  |  |
| F061 | 142 built-in studies (averages, oscillators, volatility, trend, volume, statistics, levels, order flow) | Tested | GP › + study · engines/indicators.ts, studyLib.ts | klines | L | indicators.test.ts, session18.test.ts |  |
| F062 | Custom studies via VFL formula language | Tested | GP › + study › custom · STUDY | calculated | L | indicators.test.ts › formula language |  |
| F063 | Drawing tools: horizontal, trend, rectangle, Fibonacci | Verified | GP toolbar | — | M | chartAxes.test.ts |  |
| F064 | Log scale, auto/manual price scale, follow | Verified | GP | — | S | chartAxes.test.ts |  |
| F065 | Linked crosshair & symbol across panels | Verified | link groups | — | M | chartAxes.test.ts · workspace.test.ts |  |
| F066 | Point & figure, Kagi, three-line break | Verified | GP › type · box% / rev / lines | klines | M | altCharts.test.ts | Built from candles: intrabar order is unknown (P&F uses each bar's high before its low only when that extends the column). |
| F067 | Harmonic patterns, Elliott counts, fair value gaps, candlestick patterns | Verified | GP › patterns · SCAN | klines | XL | session18.test.ts | Tolerances are Veltrix’s own: MotiveWave does not publish its. A pattern is a description, not a forecast. |
| F181 | Vortex, Coppock, Elder Ray, Klinger, Center of Gravity, Ease of Movement, VIDYA, Fisher studies | Tested | GP › + study | klines | S | indicators.test.ts › causality; mwStrategies.test.ts |  |
| F188 | Drawing tools: parallel channel, Fibonacci extension, Gann fan, text notes | Verified | GP toolbar ⫽ FibX Gann ✎ | klines | M |  |  |
| F190 | Big Trades on the candle chart and footprint | Verified | GP › big trades · FP › big | trades | S |  |  |
| F195 | Drawing editing: select, move, delete | Verified | GP › click / drag / Delete / Esc | klines | M |  |  |
| F203 | Drawing endpoint handles, colours, channel-edge alerts | Verified | GP › drag a handle · colour swatches · 🔔 on a channel | klines | M |  |  |
| F216 | 29 further drawing tools | Verified | GP › more tools… | klines | L | drawMath.test.ts |  |
| F217 | Snapping, common angles, object list, lock, width and dash for drawings | Verified | GP › snap · objects | klines | S | drawMath.test.ts |  |
| F218 | Trade plan drawing that becomes an order | Verified | GP › more tools › trade plan › place (SIM) | simulated | M | drawMath.test.ts, exits.test.ts |  |
| F219 | Range volume profile drawing | Verified | GP › more tools › range profile | klines | M | drawMath.test.ts | From candles: volume spread over each bar’s range. |
| F220 | Scroll-back through all history | Verified | GP › drag left | klines | S |  |  |
| F221 | Comparison instrument on the chart | Implemented | GP › compare | klines | S |  |  |
| F222 | Important levels: prior day, week and month, initial balance, swings | Tested | GP › levels | klines | M | levels.test.ts | Volume levels come from candles and are approximate. |
| F223 | Confluence zones | Tested | GP › levels › confluence | klines | S | levels.test.ts | Arithmetic is Veltrix’s: DeepCharts does not publish its. |
| F224 | Price gap detector | Tested | GP › levels › gaps | klines | S | levels.test.ts |  |
| F259 | Tick chart: every trade against the best bid and ask | Verified | TICK | trades + best quotes | M | session20.test.ts | Quotes exist only from the moment the app connected or from a recording. |

## Options

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F068 | Options chain (OMON) | Verified | OMON | Deribit REST | M |  |  |
| F069 | Greeks: delta, gamma, vega, theta, rho, vanna, charm | Tested | options/blackscholes.ts | calculated | M | options.test.ts |  |
| F070 | Implied volatility solver | Tested | impliedVol() | calculated | S |  |  |
| F071 | Volatility smile, term structure, 25Δ RR/BF, surface | Verified | OVDV | calculated | M |  |  |
| F072 | IV rank / percentile (DVOL) | Tested | OVDV › DVOL | Deribit DVOL | S | derivStats.test.ts › IV rank / percentile |  |
| F073 | Expected move | Tested | termStructure() | calculated | S |  |  |
| F074 | Max pain (descriptive) | Tested | OMON header · GEX › OI | calculated | S |  |  |
| F075 | Put/call OI & volume ratios | Tested | OMON header | calculated | S |  |  |
| F076 | GEX / DEX / vanna / charm exposure by strike + gamma flip | Verified | GEX | estimated | L |  | Dealer positions are not published — estimates only. |
| F077 | Options flow (live trades, premium, size/OI, block, unusual score) | Verified | OFLOW | Deribit WS | M |  | Opening/closing unknown. |
| F078 | Strategy builder & payoff/scenario analysis | Tested | OSB | calculated | M |  |  |
| F079 | Historical options chains / historical flow | Blocked by external limitation | — | paid | M |  |  |
| F247 | Option calculator (OVME) | Verified | OVME | Deribit | M | lab.test.ts |  |
| F248 | Volatility cone and distribution implied by option prices | Verified | CONE | Deribit + klines | L | lab.test.ts | Implied probabilities are risk-neutral, not forecasts. |

## Derivatives

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F080 | Funding rate history & cumulative funding | Verified | DERIV | Binance REST | S |  |  |
| F081 | Open interest history | Verified | DERIV | Binance REST | S |  |  |
| F082 | Long/short ratios (accounts, top traders), taker ratio | Verified | DERIV | Binance REST | S |  |  |
| F083 | Perp basis | Verified | DERIV | Binance REST | S |  |  |
| F084 | Liquidations (per symbol & market-wide) | Tested | DERIV › Liquidations | Binance WS | S | session17.test.ts › liquidations | Exchange samples 1/s/symbol — lower bound. |
| F085 | Cross-exchange funding / OI / basis (Binance, Bybit, OKX) | Tested | DERIV › Cross-exchange · FUND | multi REST | M | derivStats.test.ts › funding normalisation |  |
| F086 | Mark/index/funding live | Verified | DES · session | Binance WS | S |  |  |
| F271 | Funding, open interest and basis on nine venues | Verified | DERIV › Cross-exchange · BTMM | REST | M | scripts/xex-live.ts |  |
| F272 | Liquidations from Binance, OKX and Bitfinex in one feed | Verified | DERIV › Liquidations | WebSocket | M | session24.test.ts | Binance samples one per symbol per second (a lower bound); Bybit per instrument only. |

## Quant

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F087 | Return distribution, moments, histogram vs normal | Tested | QNT | klines | M | quant.test.ts |  |
| F088 | VaR / CVaR (historical & parametric) | Tested | QNT | calculated | S |  |  |
| F089 | Hurst exponent, autocorrelation (returns & \|returns\|) | Tested | QNT | calculated | S |  |  |
| F090 | Realised vol estimators (close-close, Parkinson, Garman-Klass) | Tested | QNT | calculated | S |  |  |
| F091 | Correlation matrix, betas, rolling correlation, COMP | Tested | CORR | calculated | M |  |  |
| F092 | Data export (CSV) | Tested | QNT › CSV | — | S | session17.test.ts › CSV |  |
| F249 | Pairs: hedge ratio, cointegration, spread back-test | Verified | PAIR | klines | L | lab.test.ts |  |
| F250 | Volatility forecast (GARCH) | Verified | VOLF | klines | L | lab.test.ts |  |
| F251 | Portfolio weights | Verified | ALLOC | klines | L | lab.test.ts |  |
| F252 | Event studies | Verified | EVNT | klines | M | lab.test.ts |  |

## Backtesting

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F093 | Event-driven backtester (no look-ahead, next-open fills) | Verified | BT · quant/backtest.ts | klines | XL | quant.test.ts › backtester |  |
| F094 | Fees, slippage, historical funding, leverage | Tested | BT | calculated | M |  |  |
| F095 | Stops/targets intrabar (stop-first conservative) | Tested | BT | calculated | S |  |  |
| F096 | Position sizing: fixed fraction, volatility target | Tested | BT | calculated | S |  |  |
| F097 | Daily loss limit (risk limit) | Tested | BT | calculated | S |  |  |
| F098 | Exhaustive grid optimiser with heat map | Verified | BT › Optimise | calculated | M |  |  |
| F099 | Genetic optimiser (seeded) | Tested | BT › Genetic | calculated | M |  |  |
| F100 | Walk-forward analysis (rolling/anchored, OOS stitching, efficiency) | Verified | BT › Walk-fwd | calculated | M |  |  |
| F101 | Monte Carlo trade bootstrap | Verified | BT › Monte Carlo | calculated | S |  |  |
| F102 | Benchmark comparison, full metric set, assumption disclosure | Verified | BT | calculated | M |  |  |
| F103 | Strategy templates (5) + formula strategies | Verified | BT | calculated | M |  |  |
| F104 | Saved runs / strategy versioning & comparison | Verified | BT › Runs | — | S | session17.test.ts › saved runs |  |
| F105 | Tick-level / order-book backtesting on recordings | Verified | TBT · quant/tickBacktest.ts | recordings | XL |  |  |
| F106 | Portfolio-level (multi-asset) backtests | Verified | PORT | klines | L | portfolio.test.ts |  |
| F142 | Tick strategies: stacked-imbalance, absorption fade, sweep+OBI | Tested | TBT | recordings / historical trades | M | tickBacktest.test.ts |  |
| F144 | Tick-backtest parameter sweep (grid heat map) | Tested | TBT › Sweep | recordings / historical trades | S | tickBacktest.test.ts |  |
| F158 | Passive limit entries in tick backtests (queue model, timeout) | Tested | TBT › entry | recordings / historical trades | M | tickBacktest.test.ts |  |
| F167 | Tick-backtest walk-forward (rolling / anchored) on recordings & historical trades | Verified | TBT › Walk-fwd | recordings / historical trades | M | tickBacktest.test.ts › walk-forward |  |
| F168 | Multi-recording batch runs | Tested | TBT › Batch | recordings | S | tickBacktest.test.ts › batch |  |
| F169 | Tick backtests in a Web Worker (run, sweep, walk-forward, batch) with stop | Verified | quant/tbtWorker.ts · TBT › ■ stop | recordings / historical trades | M | tbtWorker.test.ts |  |
| F180 | MotiveWave indicator strategies (10) | Tested | BT / PORT › strategy "MW · …" | klines | M | mwStrategies.test.ts (formulas, determinism, no look-ahead) |  |
| F189 | Portfolio strategy parameters and optimisation | Verified | PORT › params · Optimise | klines | M | portfolio.test.ts › optimisation |  |

## Replay

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F107 | Record live trades + order book (IndexedDB) | Verified | REPLAY › record | recorded | M | session17.test.ts › recorder |  |
| F108 | Deterministic replay with speed, pause, step, seek | Verified | REPLAY · data/replay.ts | replay | L | replay.test.ts |  |
| F109 | Historical trade-window replay (REST) | Verified | REPLAY › Historical trades | historical trades | M |  |  |
| F182 | Jump by number of trades, skip empty periods, 1k×/4k× speed | Tested | REPLAY › +100tr · skip gaps · speeds | recordings / historical trades | S | replay.test.ts |  |

## Paper trading

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F110 | Simulated account, positions, P&L, fees | Verified | PAPER · paper/engine.ts | simulated | L | engines.test.ts › PaperEngine |  |
| F111 | Order types: market, limit, stop, stop-limit; GTC/IOC/FOK; post/reduce-only | Tested | PAPER | simulated | M |  |  |
| F112 | Fills by walking live L2 book; queue model for limits | Verified | PAPER | simulated | M |  |  |
| F113 | Brackets / OCO | Tested | PAPER › TP/SL | simulated | M | engines.test.ts, execPro.test.ts |  |
| F114 | Funding on perps at real funding times | Tested | paper/instance.ts | simulated | S | coverage.test.ts › perpetual funding on the paper account |  |
| F115 | Risk limits (order size, notional, daily loss, margin) | Tested | PAPER › Account | simulated | S |  |  |
| F116 | Execution log & equity curve | Verified | PAPER | simulated | S | session17.test.ts › paper account |  |
| F117 | Real-money execution | Researched | — | exchange API keys | XL |  |  |
| F208 | Trading Statistics (Bookmap): flat-to-flat positions, MAE/MFE, post-trade excursions | Verified | TSTAT | paper + trades | M | tradeStats.test.ts |  |
| F210 | Order automation (Bookmap Execution Pro): breakeven, trailing stop, cancel all on flat, resize on scale-out, cancel rest after partial fill | Verified | PAPER › Account › Order automation | simulated | M | execPro.test.ts | Payup (chasing a limit) and VWAP orders not implemented — they would send orders on the user’s behalf with fill behaviour the simulator can only guess. |
| F215 | Orders, positions and alerts stay live without a panel | Verified | data/keepOpen.ts | live | M | session17.test.ts › held open |  |
| F233 | Trading from the chart, heatmap and ladder | Verified | GP / HM › trade · DOM › trade bar | simulated | L | exits.test.ts |  |
| F234 | Exit strategies: up to three steps, ticks or percent, size from risk | Verified | PAPER › Exits | simulated | L | exits.test.ts |  |
| F235 | If-touched, trailing, step-trailing and chasing orders, expiry, OCO entry pairs | Tested | PAPER › ticket | simulated | L | exits.test.ts |  |
| F236 | Trade journal: dashboard, drill-down, calendar, playbook, what-if rules | Verified | JRNL | simulated / imported | L | journal.test.ts |  |
| F237 | Day overview | Verified | JRNL › Today | simulated | M | day.test.ts |  |

## Terminal

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F118 | Command line with mnemonics (FN, SYMBOL FN) | Verified | top bar · workspace/commands.ts | — | M | commands.test.ts |  |
| F119 | Command palette (Ctrl+K) with recents & favourites | Verified | Ctrl+K | — | M | workspace.test.ts · e2e |  |
| F120 | Market monitor (WEI) & heat map (IMAP) | Verified | WEI | Binance REST | S |  |  |
| F121 | Screener (MOST/EQS analogue) | Verified | SCRN | Binance REST | M |  |  |
| F122 | News aggregator with search & topic tags (N/TOP/NSE) | Verified | N | public RSS (proxy) | M |  | Headlines/summaries only; needs dev/desktop proxy. |
| F123 | Instrument description (DES) | Verified | DES | Binance exchangeInfo | S |  |  |
| F124 | Alerts (price, formula, order-flow, funding) + log, sound, desktop notifications | Tested | ALRT | live | M | alertsWiring.test.ts (hooks → rules → hits), alertRules.test.ts |  |
| F125 | Economic calendar with reminders (ECO) | Verified | ECO | public weekly export (proxy) | M | markets.test.ts, day.test.ts | Schedule only: the source does not contain the results. Current week. |
| F126 | Bloomberg proprietary news, research, chat, fundamentals | Blocked by external limitation | — | licensed | XL |  |  |
| F196 | Alerts on drawn lines (horizontal, trend ray) | Verified | GP › select line › 🔔 alert | live | M | alertRules.test.ts › line alerts |  |
| F197 | Burst alerts with message templates (Bookmap) | Tested | ALRT › Burst | trades / flow events | M | alertRules.test.ts › burst alerts, templates | Iceberg/stop bursts use MBP heuristics; ${multi} aggregation not used (one alert per burst). |
| F211 | Large Trades Alert (Bookmap): whole tapes or individual trades ≥ size | Verified | ALRT › Large trades | trades / L3 ids | S | session13.test.ts › Large Trades Alert tracker |  |
| F225 | Market scanner over many markets and bar sizes | Verified | SCAN | klines | L | session18.test.ts |  |
| F226 | Historical price table (HP) | Verified | HP | klines | S | markets.test.ts |  |
| F227 | Seasonality (SEAG) | Verified | SEAG | klines | M | markets.test.ts |  |
| F228 | Rates monitor (BTMM) | Verified | BTMM | REST | M | markets.test.ts |  |
| F229 | Exchange volumes, cross rates, market movers (EMI, FXC, MOV) | Verified | EMI · FXC · MOV | REST | M | markets.test.ts |  |
| F230 | Save any panel as a picture or table (GRAB) | Verified | panel menu › Save image / Save tables | — | S | markets.test.ts |  |
| F231 | Spreadsheet with live market formulas | Verified | SHEET · quant/sheet.ts | live + REST | L | sheet.test.ts | One sheet of 200 × 26 cells per panel; 24-hour figures are polled every 15 s, bars every minute. |
| F238 | Alerts that place simulated orders, speak, and keep hours | Verified | ALRT | live | M | alertsWiring.test.ts |  |
| F273 | Market Context (CTX): sentiment, stablecoins, Bitcoin network, macro | Verified | CTX | alternative.me, CoinGecko, DefiLlama, mempool.space, Yahoo (unofficial), US Treasury | L | session24.test.ts | Macro quotes come from an unofficial endpoint and may stop; daily closes only. |

## Workspace

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F127 | Split/tab docking layout with drag-and-drop | Tested | workspace | — | L |  |  |
| F128 | Resizable panels | Verified | gutters | — | S | workspace.test.ts |  |
| F129 | Multiple named workspaces + 5 presets, persistence & restore | Verified | workspace tabs | — | M | workspace.test.ts · e2e |  |
| F130 | Link groups (symbol & crosshair sync) | Verified | tab colour squares | — | M | workspace.test.ts |  |
| F131 | Pop-out window for multi-monitor | Verified | tab menu › Pop out | — | M |  |  |
| F132 | Workspace import/export (JSON) | Tested | workspace menu | — | S | session13.test.ts › workspace import |  |
| F145 | Optimiser & walk-forward in a Web Worker | Verified | quant/optWorker.ts | — | S |  |  |
| F146 | Desktop shell (Electron) with local server, news proxy, native pop-out windows | Verified | npm run desktop · electron/main.cjs | — | M |  | No installer/packaging yet; each window runs its own data sessions. |
| F160 | Cross-window session sharing (one connection per instrument for all windows) | Verified | core/shared.ts · pop-out footer ⇄ shared feed | — | M |  |  |
| F161 | Portable desktop build (no installer) | Verified | npm run package → release/Veltrix-<os>-<arch>/ | — | M |  | Not code-signed; SmartScreen/Gatekeeper warn on first launch. |
| F170 | End-to-end smoke suite on the real desktop app | Verified | npm run e2e [-- --packaged] | live public data | M |  |  |
| F183 | Zip distribution of the portable build | Verified | npm run package:zip | — | S |  |  |
| F191 | App window / taskbar icon | Implemented | electron/icon.png (scripts/make-icon.mjs) | — | S |  |  |
| F198 | Accessibility: keyboard tabs, radio groups, named regions, live alerts | Verified | tabs ←/→ Enter, Seg arrows, Shift+F10 panel menu | — | M |  | Canvas contents (heatmap, footprint, charts) are not described to screen readers. |
| F204 | Accessible data tables for canvas panels | Verified | DOM / VAP / FP / GP / HM › table | — | M |  |  |
| F205 | Soak test (resource use over time) | Verified | node scripts/soak.mjs [min] [--packaged] | — | S |  |  |
| F232 | Scripts in JavaScript (Bookmap API, ACSIL, SDK equivalent) | Verified | SCRIPT · engines/script.ts | live | XL | script.test.ts, e2e | JavaScript only; book updates ten times a second, 20 levels. |
| F258 | Flow Desk: location → aggression → execution, price highlighted across all panels | Verified | WS:FLOWDESK |  | M | session19.test.ts |  |
| F266 | Windows installer with desktop icon and automatic updates | Verified | npm run installer · status bar | — | M | desktop.test.ts, scripts/persist.mjs | Windows only; not code-signed. |

## Data

| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |
|---|---|---|---|---|---|---|---|
| F133 | Data provenance registry & diagnostics (DIAG) | Verified | DIAG · status bar · badges | — | M |  |  |
| F134 | Binance depth sync with sequence-gap detection & resync | Verified | data/binance.ts · DepthSync | L2 | M | orderbook.test.ts |  |
| F135 | Reconnecting WebSockets with back-off, fail-over hosts, stale watchdog | Tested | data/ws.ts | — | M | reconnect.test.ts |  |
| F136 | REST rate limiting & retry (429/418) | Tested | data/ws.ts | — | S | coverage.test.ts › REST rate limiter |  |
| F137 | Bybit / OKX streaming connectors (trades, books) | Verified | data/venues.ts (BYBIT:, OKX:) | WS | L | venues.test.ts |  |
| F138 | Coinbase L2 + matches stream; L3 snapshot polling | Verified | data/venues.ts (COINBASE:) · DOM › MBO | L2 + L3 snapshots | L | venues.test.ts | L3 WebSocket requires auth; snapshots are polled (orders between polls not observed). |
| F139 | Generic feed interface & multi-venue instrument registry | Tested | data/feeds.ts · data/instruments.ts | — | M | venues.test.ts |  |
| F159 | Performance benchmark suite | Tested | tests/perf.test.ts | — | S |  |  |
| F212 | Render cost per panel (Sierra-style performance statistics) | Verified | DIAG › Render cost · scripts/render-cost.mjs | calculated | S | renderCost.test.ts |  |
| F213 | Keeps working while covered or minimised | Verified | core/clock.ts · electron/main.cjs · scripts/background.mjs | — | M | clock.test.ts |  |
| F214 | Exchange request limits handled | Tested | data/ws.ts getJSON · data/binance.ts backfillTrades | — | S | rateLimit.test.ts |  |
| F267 | Six more live venues: Kraken, Bitstamp, Bitfinex, Upbit spot; Hyperliquid, Bitget perpetuals | Verified | data/venues2.ts (KRAKEN:, BITSTAMP:, BITFINEX:, UPBIT:, HYPER:, BITGET:) | L2 + trades | L | session24.test.ts · scripts/venues-live.ts | Bitstamp 100, Upbit 15, Hyperliquid 20 levels (levels 6-20 refreshed every 10-15 s); Hyperliquid has no trade backfill. |
| F268 | Spot Multibook over five USD books, Multibook with Bitget | Verified | AGGS: · AGG: | calculated | M | session24.test.ts |  |
| F274 | Local data relay for public sources without CORS | Tested | electron/dataProxy.cjs · config/data-proxy.json | — | S | session24.test.ts |  |

