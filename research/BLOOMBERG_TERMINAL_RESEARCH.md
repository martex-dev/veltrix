# Bloomberg Terminal — Research Dossier (publicly documented functionality)

Research date: 2026-11-28. Sources: Corporate Finance Institute function list (2019), University of Delaware Lerner function list (2018), several university getting-started guides found via search. bloomberg.com product page and WallStreetOasis → HTTP 403. No proprietary material used.

## Interaction model
- **Command-line navigation**: `<security> <market sector key> <FUNCTION> <GO>`; e.g. `IBM US <EQUITY> GP <GO>`. Function mnemonics are 2–5 letters. Non-security functions run directly (`WEI <GO>`).
- **HELP** key opens context help for the current screen; HELP HELP → live help desk. **MENU** goes back up; **LAST** = last 8 screens; **GRAB** = screenshot to email; **EASY** = tips.
- **Launchpad (BLP)**: user-composed multi-panel monitors; **NW** custom monitor; **PDF** personal defaults; 4-panel layout; linking of panels to a security.
- **Excel / API (BBXL)**: data export.
Veltrix replicates the command model: a global command line accepting `BTCUSDT GP`, `OMON BTC`, `WEI`, etc., with HELP, back/forward history, and recent functions.

## Function inventory (mapped to crypto)
| Mnemonic | Bloomberg function | Crypto equivalent in Veltrix | Feasible with free data |
|---|---|---|---|
| WEI / WEIF | World equity indices / futures monitor | **WEI**: crypto market monitor (majors across exchanges, % change, volume) | ✅ |
| MOST | Most active securities | **MOST**: top volume / gainers / losers screener | ✅ |
| MOV / IMOV | Index movers | **MOV**: biggest contributors to aggregate move | ✅ |
| IMAP | Global performance heat map | **IMAP**: crypto heat map by 24h change | ✅ |
| EMI | Exchange volumes | **EMI**: volume by exchange for an asset | ✅ |
| GP / GPO / GIP / G | Price charts (line/OHLC/intraday/custom technical) | **GP**: main chart with studies | ✅ |
| COMP / TRA | Comparative / total returns | **COMP**: normalised return comparison | ✅ |
| HP / HCPI | Historical price table | **HP**: OHLCV table export | ✅ |
| QR | Time & sales | **QR**: time & sales | ✅ |
| VAP | Volume at price | **VAP**: volume profile | ✅ |
| TSM / VWAP dashboards | VWAP analysis | VWAP study + anchored | ✅ |
| BQ / DES | Quote / description | **DES**: instrument spec (tick size, lot, contract, funding interval) | ✅ |
| OMON | Option monitor | **OMON**: Deribit option chain | ✅ |
| OVME | Option valuation (Black-Scholes) | **OVME**: option calculator with Greeks | ✅ |
| HIVG / OVDV | Historical IV / vol surface | **OVDV**: vol surface/smile/term structure; **HIVG** IV history (Deribit DVOL index) | ✅ |
| BETA | Beta calculator | **BETA** in quant module | ✅ |
| CORR | Correlation calculator | **CORR** correlation matrix | ✅ |
| ECO | Economic calendar | **ECO**: this week's releases (schedule, forecast, previous; no results) and option expiries | ◐ |
| N / TOP / NSE / CN | News, top news, news search, company news | **N/TOP**: RSS crypto news aggregator with search & filtering | ◐ (public RSS; headlines only) |
| ALRT | Alerts | **ALRT**: price/indicator/order-flow alerts | ✅ |
| BLP / NW | Launchpad / custom monitor | Workspace system | ✅ |
| FXC / WFX | FX matrix | **FXC**: cross-rate matrix of majors vs stables | ✅ |
| BTMM | Country rates monitor | **BTMM**: funding/basis/rates monitor | ✅ |
| MEMB | Index members | — | ❌ |
| FA / ERN / EE / ANR | Fundamentals / estimates | not applicable to crypto | ❌ |
| SRCH / YAS / CDS... | Fixed income | not applicable | ❌ |
| MSGM / IB | Messaging | out of scope (licensed network) | ❌ |
| BI | Bloomberg Intelligence research | out of scope | ❌ |
| PORT / risk | Portfolio analytics | **PORT**: paper portfolio + risk (VaR/CVaR, exposure) | ✅ |
| EQS | Equity screener | **EQS → SCRN**: crypto screener (filters on change, volume, funding, OI) | ✅ |
| HELP / LAST / GRAB | Navigation | Help, history, PNG export | ✅ |

## Explicitly impossible without licensed data
Bloomberg proprietary news & BI research, consensus estimates, IB chat network, fixed-income pricing (BVAL), fundamentals for equities, macro consensus forecasts.

## Session-18 additions (December 2026)
- Only one further public command list could be read (NYU popular commands: BETA, GP, EQS, PORT, GC3D, WACC, ANR, BPS, KI, PIB, GRAB); other library guides return 404.
- Built since: HP, SEAG, BTMM, EMI, FXC, MOV, **ECO** (this week's releases from Forex Factory's public export, with reminders), OVME, GRAB (save any panel as image or CSV), and SHEET, whose BDP / BDH functions follow the idea of the Excel link.
