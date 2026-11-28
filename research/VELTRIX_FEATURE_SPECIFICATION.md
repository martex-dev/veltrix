# Veltrix Feature Specification

How the researched capabilities are unified into Veltrix modules. The authoritative per-feature status lives in `src/registry/features.ts` (→ `FEATURE_REGISTRY.md`).

## 1. Order-flow workstation
| Veltrix component | Unifies | Specification |
|---|---|---|
| **HM — Liquidity heatmap** | Bookmap heatmap/volume dots/COB/imbalance, DeepDom heatmap & bubbles, MotiveWave Order Heatmap, Jigsaw Auction Vista | Book sampled every 250 ms into price buckets (~0.002 % of price); percentile cut-off + gamma; 4 palettes; trade bubbles clustered per 3-px slice (smart/price/none) with aggressor-gradient colour and size ∝ √(vol/avg); bottom aggressor-split volume strip; BBO lines; COB histogram; flow-event markers (▲▼ sweep, ◇ iceberg heuristic, ✕ pulled liquidity); wheel/axis zoom, drag pan, follow/re-centre; tooltip with resting size; hatched "not recorded" region. |
| **FP — Footprint** | Sierra Numbers Bars, MotiveWave Volume Imprint, DeepCharts Deep Print, Jigsaw JT FootPrint | Bar types time/tick/volume/range/renko/delta/reversal; rows × tick grouping (auto); modes Bid×Ask, Delta, Volume, Split profile, Profile; diagonal/horizontal imbalance (ratio, min volume), stacked zones (N rows) extended right; POC outline; value area; naked POC lines; UA markers; ABS/EXH/ΔDIV heuristic labels; Sierra-style stats rows (volume, delta, delta %, CVD, max/min Δ, trades, duration); size filter. |
| **DOM — Ladder** | Sierra Trading DOM, Jigsaw Depth & Sales, MotiveWave DOM, DeepCharts DOM | 14 column types (orders, P/S bid/ask, sold/bought session volume, current & recent traded per side, bid/ask depth with bars, price, delta, VP); ladder compression; P/S window; recent timeout; fill-compensation toggle; highlight threshold; click-to-trade (SIM: limit below/above market, stop otherwise; cancel at price); footer: depth ±20, OBI, spread, net P/S, SIM position. |
| **QR — Tape** | Jigsaw Reconstructed Tape/Summary Tape, DeepDom Advanced T&S, Bloomberg QR | Reconstructed vs raw; side filter; size range; block highlight (auto p99); notional; fills & levels columns; pause; pace & balance. |
| **OF — Dashboard** | Jigsaw Smart Gauge, Bookmap imbalance indicators & CVD, DeepDom market-structure meters | Pace of tape (rate, percentile, avg, peak); market balance; distance-weighted OBI; near/far liquidity sentiment; vol regime percentile; median/p99 print; session VWAP; price & CVD charts; event log with heuristic markers. |
| **VAP — Profiles** | Sierra VbP/TPO, MotiveWave TPO, DeepCharts Deep Profile Values | Volume/delta/TPO; last N hours or UTC day; rows; VA %; POC/VAH/VAL; HVN/LVN; IB; single prints. |

## 2. Charts & studies
GP chart with candles/OHLC/line/area/Heikin-Ashi/close-Renko; 35 studies (registry in `engines/indicators.ts`); VFL custom studies; drawings; log scale; linked crosshair. Bar-level delta/CVD from exchange taker-buy volume.

## 3. Options & derivatives
OMON chain (bid/mark/ask in USD or coin, IV, Δ, Γ$, OI, volume, P/C, max pain); OVDV (smile by moneyness/strike/delta, term structure with 25Δ RR/BF, surface, DVOL IV rank/percentile); GEX (GEX/DEX/vanna/charm/OI by strike, gamma flip, 3 dealer assumptions); OFLOW (premium, size/OI, block, unusual score, 1h premium split); OSB (10 templates, T+n and IV-shift scenarios, Greeks, break-evens); DERIV (funding, cumulative funding, OI, L/S, taker ratio, basis, liquidations, cross-exchange).

## 4. Quant
QNT, CORR/COMP, BT (strategies, costs, funding, sizing, risk limit, grid & genetic optimisation heat map, walk-forward, Monte Carlo, trades, saved runs, assumptions), STUDY (VFL editor with docs and push-to-charts).

## 5. Terminal & workflow
WEI/IMAP, SCRN/MOST, N/TOP, DES, ALRT, PAPER, REPLAY, DIAG, HELP; command line; palette; workspaces; docking; link groups; pop-out windows; export/import.

## 6. Cross-cutting requirements
- Provenance badge on every panel; DIAG lists every stream.
- Heuristic outputs typed and labelled.
- No fabricated data; missing history rendered as missing.
- Simulated execution always labelled SIM.
