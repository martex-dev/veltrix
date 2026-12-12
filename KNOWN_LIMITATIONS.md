# Known Limitations

Honest list. Each item names the cause and whether it is a data limitation (cannot be fixed without other data) or an engineering gap (can be fixed).

## Data limitations (external)
| Limitation | Effect | Status |
|---|---|---|
| No free historical L2 order-book data | Heatmap/DOM history exists only from when Veltrix connected or from local recordings. The time before that is left plain and marked "order book recorded from here". Historical replays from REST are **trades only**. | Permanent for free data |
| Binance/Bybit/OKX publish MBP (L2), not MBO (L3) | No per-order queue positions or MBO iceberg detection on those venues; iceberg detection is an MBP heuristic. OKX does publish order counts per level. | Coinbase: public REST L3 snapshots polled (largest order & counts per level); its L3 WebSocket requires auth |
| Binance `forceOrder` is sampled (≤ 1 per symbol per second) | Liquidation totals are a lower bound (labelled in UI). | Permanent |
| Binance `futures/data` endpoints retain 30 days | OI, long/short and taker-ratio history limited to 30 d. | Permanent |
| Deribit chain is a current snapshot | No historical chains/flow; IV rank uses DVOL index only. | Permanent for free data |
| Options open/close status unpublished | Options-flow "bull/bear" is an estimate from taker side × delta. | Permanent |
| Dealer positioning unpublished | GEX/DEX/vanna/charm are assumption-dependent estimates. | Permanent |
| Free economic calendar has no results | `ECO` shows this week's schedule with forecast and previous values, not the published figure; it needs the local proxy. | Permanent for free data |
| RSS headlines only | News shows titles/summaries + links; requires the local proxy. | — |
| Hyperliquid book: 5 levels fast, 20 levels every 10-15 s; no trade history API | Levels 6-20 can be up to 15 s old; footprint and tape start when the panel opens. | Permanent for free data |
| Bitstamp 100 levels, Upbit 15 levels per push | Depth beyond that is not visible on those venues. | Permanent |
| Relay sources (Bitfinex REST, Bitstamp history, Yahoo, US Treasury) | Need the desktop app or dev server; a plain browser shows them unavailable. Yahoo's chart endpoint is unofficial and may stop. | By design |
| KRW converted at the ECB daily fix | The Korea premium against the fix moves with the won during the day; the premium against Upbit KRW-USDT is shown beside it. | Permanent for free data |
| Lead/lag needs movement | With fewer than 20 price changes in the window, or when all venues move within 200 ms, no leader is named. | By design |
| Exchange timestamps are ms | No microsecond ordering between trade and depth streams. | Permanent |

## Engineering gaps
| Gap | Notes |
|---|---|
| Trade/depth cross-stream ordering | Pulling/stacking "net of fills" compensation is approximate within one 100 ms depth interval. |
| Multibook scope | `AGG:` aggregates Binance/Bybit/OKX USDT perps; `AGGS:` aggregates Binance spot (USDT→USD at the Coinbase USDT-USD mid, 15 s poll) + Coinbase spot, and may cross by the ~1 bp residual basis (shown). Trades merged in arrival order with monotonic timestamp clamping. Coinbase public L2 is top-50 levels and has no sequence numbers (gaps undetectable). |
| Candles for non-Binance venues | Charts/quant use the Binance market of the same base (labelled 'candles: …'). |
| Historical trade windows | Binance only (other venues expose only recent trades); backfill depth varies by venue (Bybit: last 1000 trades). |
| Tick backtests | Single instrument, fixed size; walk-forward optimises the first two strategy parameters (5×5 grid) by return; each fold replays from the first event (cost grows with fold count); passive entries use the MBP queue model (cancellations ahead are not visible); trades-only data fills at last ± N ticks; short recordings are statistically weak. |
| Order-level fill tracking | Coinbase only; orders placed after the last level-3 snapshot are unknown until the next poll. |
| Heatmap memory | 14,400 columns per session (~1–4 h depending on activity). Long sessions roll off. Stored as changes: about 2.2 KB per column for a deep book. |
| Process memory | 710–780 MB (measured over 8 hours, level after about 80 minutes) for the four-session Multibook workspace, of which roughly 300 MB is Chromium's own heap (mostly pooled free pages). |
| Chart history | Older bars load while scrolling left; studies are computed over the loaded bars only. |
| Levels and range profiles on charts | Built from candles (volume spread over each bar's range), so POC and value area are approximate. The footprint and VAP use trades. |
| Patterns | Harmonic and Elliott tolerances and the confluence arithmetic are Veltrix's own; the vendors do not publish theirs. A pattern describes the past. |
| Spreadsheet | One sheet of 200 × 26 cells per panel; 24-hour figures are polled every 15 s, bars every minute. |
| Scripts | JavaScript only, book ten times a second with 20 levels, 500 past bars. The sandbox (worker, no network) guards against accidents; still run only code you understand. |
| Footprint context | Session profile, VWAP and candles before the first loaded trade come from one-minute candles; the profile spreads each minute's volume over its range. |
| Heatmap walls | A wall's age counts from when Veltrix first saw it. |
| Heatmap events list | Book changes are net per sample, so an order placed and pulled between two samples is not seen. |
| Footprint colouring | All 20 Sierra method names are available, but their formulas are Veltrix interpretations (Sierra documents names only); Sierra's multi-step gradients and per-method threshold inputs are reduced to one threshold. |
| DeepCharts-style indicators | Dynamic POC, Divergence Detector, Stop Spotter and Imbalance Rejector are re-implementations from the public descriptions; exact vendor formulas are unpublished. Stop Spotter thresholds are fixed defaults in the UI. |
| Bar backtester | Single instrument; no partial-fill/market-impact model beyond slippage bps (tick backtests use the paper engine's book-walking instead). |
| Paper engine | Cannot see cancellations ahead in queue (MBP); liquidation price is a simplified isolated-margin estimate; account is local to the browser profile. |
| Persistence | localStorage + IndexedDB per browser profile; no cloud sync. |
| Pop-out windows | Share the main window's sessions and paper account. Alert rules are evaluated in the main window only; a pop-out whose main window was closed falls back to its own connections. Settings edits in a pop-out stay local to it. |
| Desktop installer | Windows only, and not code-signed, so Windows may warn the first time. Security programs may delay its start or hold back single files: on one computer with several of them, the installer could not create its shortcuts, while a clean Windows had no problems. Other systems: `npm run package` makes a folder that does not update itself. |
| Performance | Bar-backtest optimisation and all tick-backtest jobs run in Web Workers; live engines (book, footprint, heatmap) stay on the main thread by design (D29). |
| Testing | E2E smoke suite needs internet (live public data) and checks rendering by the absence of crashed panels and exceptions, not pixels. |
| Price-only charts | P&F, Kagi and line break are built from candles (Binance klines), not ticks: within a bar the order of high and low is unknown; Kagi and line break use closes. |
| Portfolio backtests | Same strategy and parameters on every sleeve; rebalancing transfers are free; Binance USDT markets only; funding uses a constant 0.01 %/8 h on perps. |
| DOM Power | Limited to the ±3 % band the heatmap records; history starts when the session connected. |
| MotiveWave strategies | 10 of ~30 ported (only those with published rules); guide levels the docs leave unspecified use the zero line; default parameters only in PORT. |
| Swing profiles | Zig-zag runs on the trades loaded in the session; a swing older than the backfill cannot be found. |
| Trade Impact | Coinbase only (order ids); large-order classes require DOM › MBO polling. |
| MBO Lens | Coinbase only; snapshots every 20 s, so order ages and cancellations have that resolution; order-change and bot-remover filters (need streaming MBO) not implemented. |
| Session profiles | Beyond the loaded trades (about 20 minutes) volume profiles and VWAP are estimated from candles. US holidays are not known to the RTH sessions. |
| Chart events | The calendar covers the current week only; news only what the feeds still list. |
| Trading statistics | MAE/MFE only for positions whose whole life lies within the trades loaded in this session. |
| Order automation | No VWAP/TWAP orders; resize-on-scale-out only shrinks exits (it never grows them when you add). Simulated account only. |
| Large Trades Alert | Tapes are observed (taker ids) only on Coinbase; elsewhere reconstructed from side + matching timestamp, so two takers matched in the same millisecond merge. |
| Bookmap add-ons | Absorption/Sweeps automatic thresholds use the last 5 min before now for the whole view; Stops & Icebergs lines come from MBP heuristics; Liquidity Tracker covers the heatmap's ±3 % band without order-size filtering. |
| Drawing tools | Alerts for horizontal lines, trend rays and channel edges only; channel alerts watch the width frozen at alert time. |
| Accessibility | Tabs, segmented controls, regions, alerts and data tables (DOM, profile, footprint, chart, heatmap summary) are accessible; some settings are pointer-first. |
| Real-money execution | Not implemented by design (simulation & analytics prioritised). |
