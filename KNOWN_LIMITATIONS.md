# Known Limitations

Honest list. Each item names the cause and whether it is a data limitation (cannot be fixed without other data) or an engineering gap (can be fixed).

## Data limitations (external)
| Limitation | Effect | Status |
|---|---|---|
| No free historical L2 order-book data | Heatmap/DOM history exists only from when Veltrix connected or from local recordings. The pre-connect region is hatched "NO ORDER-BOOK HISTORY". Historical replays from REST are **trades only**. | Permanent for free data |
| Binance/Bybit/OKX publish MBP (L2), not MBO (L3) | No true per-order queue positions, large-lot tracker, MBO iceberg detection or market-maker filtering. Iceberg detection is an MBP heuristic. | Coinbase `full` (L3) connector planned |
| Binance `forceOrder` is sampled (≤ 1 per symbol per second) | Liquidation totals are a lower bound (labelled in UI). | Permanent |
| Binance `futures/data` endpoints retain 30 days | OI, long/short and taker-ratio history limited to 30 d. | Permanent |
| Deribit chain is a current snapshot | No historical chains/flow; IV rank uses DVOL index only. | Permanent for free data |
| Options open/close status unpublished | Options-flow "bull/bear" is an estimate from taker side × delta. | Permanent |
| Dealer positioning unpublished | GEX/DEX/vanna/charm are assumption-dependent estimates. | Permanent |
| No free CORS macro calendar | `ECO` not implemented. | Blocked |
| RSS headlines only | News shows titles/summaries + links; requires the local proxy. | — |
| Exchange timestamps are ms | No microsecond ordering between trade and depth streams. | Permanent |

## Engineering gaps
| Gap | Notes |
|---|---|
| Trade/depth cross-stream ordering | Pulling/stacking "net of fills" compensation is approximate within one 100 ms depth interval. |
| Single-venue sessions | Multibook (aggregated cross-exchange book) not yet built; Bybit/OKX are REST-only. |
| Heatmap memory | 14,400 columns per session (~1–4 h depending on activity). Long sessions roll off. |
| Chart history | Charts load 2,000–3,000 bars; no infinite scroll-back yet. |
| Footprint colouring | 3 of Sierra's 21 background colouring methods implemented. |
| Backtester | Bar-level only (no tick/order-book backtests on recordings yet); single instrument; no partial-fill/market-impact model beyond slippage bps. |
| Paper engine | Cannot see cancellations ahead in queue (MBP); liquidation price is a simplified isolated-margin estimate; account is local to the browser profile. |
| Persistence | localStorage + IndexedDB per browser profile; no cloud sync. |
| Pop-out windows | Each pop-out runs its own data sessions (no cross-window session sharing yet). |
| Desktop packaging | No Electron/Tauri build yet. |
| Performance | Main-thread engines; Web Worker offloading planned for multi-symbol heavy workloads. |
| Accessibility | Canvas panels are not screen-reader accessible. |
| Real-money execution | Not implemented by design (simulation & analytics prioritised). |
