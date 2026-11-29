/**
 * FEATURE REGISTRY — single source of truth for the competitive feature
 * parity matrix. `npm run registry` regenerates FEATURE_REGISTRY.md and
 * research/COMPETITIVE_FEATURE_MATRIX.md from this file.
 *
 * Status semantics (strict):
 *   Tested    = engine logic covered by automated tests (tests/*.test.ts) and wired into the UI
 *   Verified  = additionally exercised in the running app against live exchange data
 *   Implemented = works in the UI; no dedicated automated test yet
 *   Planned / Researched = not built yet
 *   Blocked by external limitation = needs data that is not freely/publicly available
 */
export type FeatureStatus = 'Not researched' | 'Researched' | 'Specified' | 'Planned' | 'In development' | 'Implemented' | 'Tested' | 'Verified' | 'Blocked by external limitation';

export const STATUS_ORDER: FeatureStatus[] = ['Verified', 'Tested', 'Implemented', 'In development', 'Planned', 'Specified', 'Researched', 'Not researched', 'Blocked by external limitation'];

export interface Feature {
  id: string;
  name: string;
  category: string;
  platforms: string[];
  desc: string;
  data: string;
  complexity: 'S' | 'M' | 'L' | 'XL';
  status: FeatureStatus;
  where: string;
  tests?: string;
  limits?: string;
  notes?: string;
}

const B = 'Bookmap',
  S = 'Sierra Chart',
  J = 'Jigsaw',
  M = 'MotiveWave',
  D = 'DeepCharts',
  BB = 'Bloomberg';

let n = 0;
const f = (category: string, name: string, platforms: string[], status: FeatureStatus, where: string, desc: string, data: string, complexity: Feature['complexity'] = 'M', extra: Partial<Feature> = {}): Feature => ({ id: `F${String(++n).padStart(3, '0')}`, category, name, platforms, status, where, desc, data, complexity, ...extra });

export const FEATURES: Feature[] = [
  // ─── order book / heatmap ───
  f('Heatmap', 'Liquidity heatmap (order-book history)', [B, D, M, J], 'Verified', 'HM panel · engines/heatmap.ts', 'Resting L2 liquidity per price over time, sampled every 250 ms into a ring buffer (4 h at default).', 'L2 depth (live)', 'XL', { tests: 'engines.test.ts › Heatmap', limits: 'History only from connect / recordings — no free historical L2 exists; region before is shown hatched "not recorded".' }),
  f('Heatmap', 'Upper/lower cut-off (percentile, adaptive)', [B], 'Implemented', 'HM › cut', 'Sizes above the visible-window percentile saturate.', 'calculated'),
  f('Heatmap', 'Contrast / gamma control', [B], 'Implemented', 'HM › γ', 'Power-curve intensity mapping.', 'calculated', 'S'),
  f('Heatmap', 'Colour maps (Veltrix, thermal, ocean, greyscale)', [B], 'Tested', 'HM › palette', '256-entry LUTs.', 'calculated', 'S', { tests: 'coverage.test.ts › heatmap colour maps' }),
  f('Heatmap', 'Volume dots / bubbles with clustering', [B, D, M], 'Verified', 'HM › trades', 'Executed volume per pixel slice at VWAP; colour = aggressor mix; smart/price/none clustering; min size filter.', 'trades'),
  f('Heatmap', 'Volume bars strip (buy/sell)', [B], 'Implemented', 'HM bottom strip', 'Aggressor-split volume per time slice.', 'trades', 'S'),
  f('Heatmap', 'BBO lines', [B], 'Implemented', 'HM', 'Best bid / ask traced through history.', 'L2', 'S'),
  f('Heatmap', 'Current order book (COB) column', [B, D], 'Implemented', 'HM › COB', 'Live resting size histogram beside the heatmap.', 'L2', 'S'),
  f('Heatmap', 'Time & price zoom, pan, auto-recentre, follow', [B], 'Implemented', 'HM', 'Wheel/axis zoom, drag pan, BBO re-centring with tolerance, follow live.', '—'),
  f('Heatmap', 'Crosshair data tooltip (resting size at cursor)', [B], 'Implemented', 'HM', 'Time, price, resting size and bucket.', 'L2', 'S'),
  f('Heatmap', 'Aggregated / cumulative depth view', [B], 'Verified', 'HM › COB › cum', 'COB column shows the running total of resting size from the best bid/ask outward, with in-view totals and bid share.', 'L2', 'S'),
  f('Heatmap', 'Multibook (cross-exchange aggregated book)', [B], 'Verified', 'AGG:<base> · MB · WS:MULTIBOOK · data/aggregate.ts', 'Synthetic book across Binance/Bybit/OKX.', 'L2 multi-venue', 'L'),
  f('Heatmap', 'Large Lot Tracker (largest single order)', [B, D], 'Verified', 'DOM › MaxOrd (Coinbase MBO snapshot)', 'Needs MBO; an MBP heuristic is planned.', 'MBO', 'M', { limits: 'Coinbase only, via polled REST level-3 snapshots (every 20 s); Binance/Bybit/OKX publish MBP only.' }),
  // ─── footprint ───
  f('Footprint', 'Bid × Ask footprint', [S, M, D, J], 'Verified', 'FP › Bid×Ask', 'Volume at bid (sell aggressors) × at ask (buy aggressors) per price row.', 'trades', 'L', { tests: 'footprint.test.ts' }),
  f('Footprint', 'Delta, volume, split-profile and profile display modes', [S, M, D], 'Implemented', 'FP › mode', 'Five display modes with intensity backgrounds.', 'trades'),
  f('Footprint', 'Bar types: time, tick, volume, range, renko, delta, reversal', [S, M, D], 'Tested', 'FP › bar type · engines/footprint.ts', 'Sierra-style bar construction from ticks.', 'trades', 'L', { tests: 'footprint.test.ts', limits: 'Renko is trade-anchored (brick opens at first trade after completion).' }),
  f('Footprint', 'Price grouping (ticks per row, auto)', [S, M], 'Tested', 'FP › rows×tick', 'Row aggregation, automatic ≈0.01% of price.', 'trades', 'S'),
  f('Footprint', 'Diagonal & horizontal imbalances (ratio, min volume, zeros-as-ones)', [S, M, D], 'Tested', 'FP › imb/diag/min', 'ask[p] vs bid[p−1]; bid[p] vs ask[p+1].', 'calculated', 'M', { tests: 'footprint.test.ts' }),
  f('Footprint', 'Stacked imbalance zones', [S, M, D], 'Tested', 'FP › stack', 'N consecutive same-side imbalances, extended right.', 'calculated', 'S'),
  f('Footprint', 'Unfinished auctions', [S, D], 'Tested', 'FP "UA"', 'Both sides traded at the bar extreme.', 'calculated', 'S'),
  f('Footprint', 'POC per bar & value area', [S, M, D], 'Tested', 'FP', 'Max-volume row, 70% value area.', 'calculated', 'S'),
  f('Footprint', 'Naked POC lines', [S, M, D], 'Tested', 'FP › nPOC', 'Bar POCs not revisited, extended until touched.', 'calculated', 'S'),
  f('Footprint', 'Absorption / exhaustion / delta-divergence signals', [D, M, J], 'Tested', 'FP › signals', 'HEURISTIC labels from footprint structure.', 'estimated', 'M', { limits: 'Heuristics, not observations.' }),
  f('Footprint', 'Per-bar statistics (volume, delta, delta%, CVD, max/min Δ, trades, duration)', [S, M], 'Tested', 'FP › stats', 'Sierra "Numbers Bars Calculated Values" subset.', 'calculated'),
  f('Footprint', 'Trade-size filter', [S, M, D], 'Tested', 'FP › size≥', 'Exclude small trades from the footprint.', 'trades', 'S'),
  f('Footprint', 'Historical footprint from backfilled trades', [S, M, D], 'Verified', 'session backfill', 'REST aggTrades backfill (default 20 min) before live.', 'historical trades'),
  f('Footprint', 'Pullback column / historical pullback delta', [S, D], 'Verified', 'FP › pullback (column after the last bar) · COT H/L', 'Sierra Chart: bid × ask since the developing bar last made a new high/low; resets on each new extreme and new bar. Historical High/Low Pullback Ask/Bid Vol Diff = COT L / COT H.', 'trades', 'M', { tests: 'footprint.test.ts › pullback column' }),
  f('Footprint', 'Sierra-style colouring methods (all 20 + delta)', [S], 'Tested', 'FP › bg: · thr (actual methods)', 'Percentage, actual-threshold, diagonal and separate bid/ask-half methods named as in Sierra Numbers Bars; formulas are documented interpretations (ui/canvas/fpColors.ts).', 'calculated', 'M', { tests: 'fpColors.test.ts', limits: 'Sierra publishes names, not formulas; gradient steps differ.' }),
  // ─── DOM ───
  f('DOM', 'Price ladder with bid/ask depth & depth bars', [S, J, M, D], 'Verified', 'DOM', 'Live L2 ladder.', 'L2', 'L'),
  f('DOM', 'Pulling / stacking (rolling window, net of executions)', [S, J, D], 'Verified', 'DOM › P/S', 'Δsize per level minus traded volume.', 'L2 + trades', 'M', { tests: 'engines.test.ts › DomEngine', limits: 'Trade/depth stream ordering is not guaranteed → compensation approximate within 100 ms.' }),
  f('DOM', 'Current traded at bid/ask (since price arrived)', [J, S], 'Tested', 'DOM › CurB/CurA', 'Jigsaw "Current Trades".', 'trades', 'S'),
  f('DOM', 'Recent traded volume (timeout)', [S], 'Tested', 'DOM › RecB/RecA', 'Sierra recent bid/ask volume.', 'trades', 'S'),
  f('DOM', 'Session volume at price & delta column, VP column', [S, J, M], 'Implemented', 'DOM', '', 'trades', 'S'),
  f('DOM', 'Configurable columns & ladder compression', [S, J, M], 'Implemented', 'DOM › columns / ×tick', '14 column types.', '—'),
  f('DOM', 'Click-to-trade (limit/stop by side), cancel at price', [S, J, M, D], 'Implemented', 'DOM', 'Routes to SIMULATED paper engine.', 'simulated'),
  f('DOM', 'Depth totals, spread, OBI, net pull/stack footer', [S], 'Implemented', 'DOM footer', '', 'calculated', 'S'),
  f('DOM', 'Number of orders per level', [S, M], 'Verified', 'DOM › #Ord (OKX live; Coinbase MBO snapshot)', 'Binance publishes no order counts; OKX does (connector planned).', 'order counts', 'S'),
  f('DOM', 'Queue position estimate for working orders', [S, J], 'Tested', 'PAPER › Orders › queue ahead', 'Displayed size ahead at placement, reduced by prints at price.', 'simulated', 'M'),
  // ─── tape ───
  f('Tape', 'Time & sales with filters (size range, side)', [J, S, D, M, BB], 'Verified', 'QR', '', 'trades', 'S'),
  f('Tape', 'Reconstructed tape (merge fills of one taker order)', [J], 'Verified', 'QR › reconstruct', 'Same ms & aggressor side → one print with VWAP, fills, levels.', 'reconstructed', 'M', { tests: 'engines.test.ts › TapeEngine' }),
  f('Tape', 'Block / large trade highlight (auto percentile)', [J, D, M], 'Tested', 'QR › block', '', 'trades', 'S', { tests: 'session13.test.ts › block / large trade highlight threshold' }),
  f('Tape', 'Pace of tape & market balance', [J, M, D], 'Verified', 'QR header · OF panel', 'Trades/s vs distribution; buy−sell balance.', 'calculated', 'M'),
  f('Tape', 'Summary tape (one row per price move)', [J], 'Verified', 'QR › Summary', 'Bought/sold, row delta and cumulative delta per price visit, coloured by move direction.', 'trades', 'S', { tests: 'engines.test.ts › Summary tape', limits: 'Rows by traded-price change (Jigsaw uses inside bid/ask area changes).' }),
  // ─── analytics ───
  f('Order-flow analytics', 'CVD (cumulative volume delta)', [B, S, M, D, J], 'Verified', 'OF · GP study · FP stats', 'Tick-level CVD; historical CVD from exchange taker-buy volume in klines.', 'trades / klines'),
  f('Order-flow analytics', 'Order-book imbalance (distance-weighted)', [B, D], 'Verified', 'OF · DOM', 'Half-life weighting by level distance.', 'L2', 'S'),
  f('Order-flow analytics', 'Near / far liquidity sentiment', [D], 'Tested', 'OF', 'Transparent formula: (bid−ask)/(bid+ask) near vs far.', 'L2', 'S', { tests: 'coverage.test.ts › near / far liquidity sentiment' }),
  f('Order-flow analytics', 'Volatility regime meter', [D], 'Tested', 'OF', 'Percentile of 30-min RV among rolling windows.', 'trades', 'S', { tests: 'session13.test.ts › volatility regime' }),
  f('Order-flow analytics', 'Large trade & sweep detection', [B, D, M], 'Verified', 'OF events · HM markers · ALRT', 'Observed events from reconstructed prints.', 'trades'),
  f('Order-flow analytics', 'Iceberg candidates (MBP heuristic)', [B, D, M, J], 'Tested', 'OF events · HM ◇', 'Executed ≫ visible at a standing level.', 'estimated', 'M', { limits: 'Heuristic; true iceberg detection needs MBO.' }),
  f('Order-flow analytics', 'Liquidity pulled / added events', [B, D], 'Tested', 'OF events · HM ✕', 'Large level removed without executions (observable cancellation; no intent claimed).', 'L2 + trades', 'M', { tests: 'coverage.test.ts › liquidity pulled / added events' }),
  f('Order-flow analytics', 'Stop-run detection', [B, D], 'Tested', 'OF events · HM » · ALRT', 'HEURISTIC: a multi-level sweep extended ≥ N ticks within T seconds.', 'trades', 'M', { tests: 'engines.test.ts › Stop-run heuristic' }),
  // ─── profiles ───
  f('Profiles', 'Volume profile with POC / VAH / VAL', [S, M, D, B, BB], 'Tested', 'VAP', '', 'trades', 'M', { tests: 'engines.test.ts' }),
  f('Profiles', 'Delta profile', [D, M], 'Implemented', 'VAP › Delta', '', 'trades', 'S'),
  f('Profiles', 'HVN / LVN (peaks & valleys)', [D], 'Tested', 'VAP', 'Local extrema of smoothed profile.', 'calculated', 'S', { tests: 'coverage.test.ts › HVN / LVN detection' }),
  f('Profiles', 'TPO market profile (letters, IB, single prints, VA by time)', [S, M, D, J], 'Tested', 'VAP › TPO', '', 'trades', 'M'),
  f('Profiles', 'Session VWAP with σ bands; daily VWAP study', [S, M, D, BB], 'Tested', 'OF · GP VWAP', 'Exact trade-weighted & bar-typical-price variants.', 'calculated', 'S'),
  f('Profiles', 'Anchored VWAP (click to anchor, ±1σ/±2σ)', [D, M, S], 'Verified', 'GP › AVWAP tool', '', 'calculated', 'S'),
  f('Profiles', 'Anchored volume profile', [D], 'Implemented', 'VAP › Anchored', 'Profile from any anchor time to now; flags when the anchor precedes loaded trades.', 'trades', 'S'),
  f('Profiles', 'Split / merged (composite) profiles', [M, D, S], 'Verified', 'VAP › Split · click + shift-click to merge, click ⊕ to split', 'One profile per N-minute period (each scaled to its own max, own POC); merged ranges are drawn as one composite.', 'trades', 'M', { tests: 'engines.test.ts › split / merged profile segments' }),
  // ─── charts ───
  f('Charts', 'Candles / OHLC / line / area / Heikin-Ashi / close-Renko', [S, M, D, BB], 'Verified', 'GP', '', 'klines', 'M'),
  f('Charts', '35 built-in studies (MAs, oscillators, volatility, trend, volume, order flow)', [S, M, D], 'Tested', 'GP › + study · engines/indicators.ts', 'Reference-tested; causality-tested.', 'calculated', 'L', { tests: 'indicators.test.ts' }),
  f('Charts', 'Custom studies via VFL formula language', [S, M], 'Tested', 'GP › + study › custom · STUDY', 'Safe vectorised expression language (no eval).', 'calculated', 'L', { tests: 'indicators.test.ts › formula language' }),
  f('Charts', 'Drawing tools: horizontal, trend, rectangle, Fibonacci', [S, M, D, B], 'Implemented', 'GP toolbar', 'Persisted per panel.', '—'),
  f('Charts', 'Log scale, auto/manual price scale, follow', [S, M], 'Implemented', 'GP', '', '—', 'S'),
  f('Charts', 'Linked crosshair & symbol across panels', [M, BB, B], 'Implemented', 'link groups', 'Colour link groups sync instrument and crosshair time.', '—'),
  f('Charts', 'Point & figure, Kagi, three-line break', [S, M], 'Verified', 'GP › type · box% / rev / lines', 'P&F on a fixed box grid (high/low method, N-box reversal, box rounded to 1/2/2.5/5×10ⁿ); Kagi on closes with yang/yin at shoulders/waists; N-line break on closes.', 'klines', 'M', { tests: 'altCharts.test.ts', limits: 'Built from candles: intrabar order is unknown (P&F uses each bar\'s high before its low only when that extends the column).' }),
  f('Charts', 'Elliott-wave auto analysis / harmonic scanner', [M], 'Researched', 'research/MOTIVEWAVE_RESEARCH.md', 'Zig-zag primitive exists (indicators.zigzag).', 'calculated', 'XL'),
  // ─── options ───
  f('Options', 'Options chain (OMON)', [BB], 'Verified', 'OMON', 'Deribit bid/ask/mark, IV, OI, volume per strike & expiry.', 'Deribit REST', 'M'),
  f('Options', 'Greeks: delta, gamma, vega, theta, rho, vanna, charm', [BB], 'Tested', 'options/blackscholes.ts', 'Black-76; finite-difference & parity verified.', 'calculated', 'M', { tests: 'options.test.ts' }),
  f('Options', 'Implied volatility solver', [BB], 'Tested', 'impliedVol()', 'Safeguarded Newton/bisection; rejects arbitrage-violating prices.', 'calculated', 'S'),
  f('Options', 'Volatility smile, term structure, 25Δ RR/BF, surface', [BB, D], 'Verified', 'OVDV', '', 'calculated', 'M'),
  f('Options', 'IV rank / percentile (DVOL)', [BB], 'Implemented', 'OVDV › DVOL', '1-year Deribit DVOL history.', 'Deribit DVOL', 'S'),
  f('Options', 'Expected move', [BB], 'Tested', 'termStructure()', 'F·σ·√T per expiry.', 'calculated', 'S'),
  f('Options', 'Max pain (descriptive)', [D], 'Tested', 'OMON header · GEX › OI', '', 'calculated', 'S'),
  f('Options', 'Put/call OI & volume ratios', [BB, D], 'Tested', 'OMON header', '', 'calculated', 'S'),
  f('Options', 'GEX / DEX / vanna / charm exposure by strike + gamma flip', [D], 'Verified', 'GEX', 'Three explicit dealer-positioning assumptions.', 'estimated', 'L', { limits: 'Dealer positions are not published — estimates only.' }),
  f('Options', 'Options flow (live trades, premium, size/OI, block, unusual score)', [D, BB], 'Verified', 'OFLOW', 'Taker direction exchange-reported; bull/bear is an estimate.', 'Deribit WS', 'M', { limits: 'Opening/closing unknown.' }),
  f('Options', 'Strategy builder & payoff/scenario analysis', [BB], 'Tested', 'OSB', '10 templates, T+n and IV-shift scenarios, position Greeks.', 'calculated', 'M'),
  f('Options', 'Historical options chains / historical flow', [BB, D], 'Blocked by external limitation', '—', 'No free historical chain data.', 'paid', 'M'),
  // ─── derivatives ───
  f('Derivatives', 'Funding rate history & cumulative funding', [BB], 'Verified', 'DERIV', '', 'Binance REST', 'S'),
  f('Derivatives', 'Open interest history', [BB], 'Verified', 'DERIV', '30 days max (exchange limit).', 'Binance REST', 'S'),
  f('Derivatives', 'Long/short ratios (accounts, top traders), taker ratio', [], 'Verified', 'DERIV', '', 'Binance REST', 'S'),
  f('Derivatives', 'Perp basis', [BB], 'Verified', 'DERIV', '', 'Binance REST', 'S'),
  f('Derivatives', 'Liquidations (per symbol & market-wide)', [], 'Implemented', 'DERIV › Liquidations', '', 'Binance WS', 'S', { limits: 'Exchange samples 1/s/symbol — lower bound.' }),
  f('Derivatives', 'Cross-exchange funding / OI / basis (Binance, Bybit, OKX)', [BB], 'Implemented', 'DERIV › Cross-exchange · FUND', 'Annualised for differing intervals.', 'multi REST', 'M'),
  f('Derivatives', 'Mark/index/funding live', [], 'Verified', 'DES · session', '', 'Binance WS', 'S'),
  // ─── quant ───
  f('Quant', 'Return distribution, moments, histogram vs normal', [BB, M], 'Tested', 'QNT', '', 'klines', 'M', { tests: 'quant.test.ts' }),
  f('Quant', 'VaR / CVaR (historical & parametric)', [BB], 'Tested', 'QNT', '', 'calculated', 'S'),
  f('Quant', 'Hurst exponent, autocorrelation (returns & |returns|)', [M], 'Tested', 'QNT', '', 'calculated', 'S'),
  f('Quant', 'Realised vol estimators (close-close, Parkinson, Garman-Klass)', [], 'Tested', 'QNT', '', 'calculated', 'S'),
  f('Quant', 'Correlation matrix, betas, rolling correlation, COMP', [BB, S], 'Tested', 'CORR', 'Inner-joined timestamps to avoid misalignment.', 'calculated', 'M'),
  f('Quant', 'Data export (CSV)', [BB, S], 'Implemented', 'QNT › CSV', '', '—', 'S'),
  f('Backtesting', 'Event-driven backtester (no look-ahead, next-open fills)', [M, S, D], 'Verified', 'BT · quant/backtest.ts', '', 'klines', 'XL', { tests: 'quant.test.ts › backtester' }),
  f('Backtesting', 'Fees, slippage, historical funding, leverage', [M], 'Tested', 'BT', '', 'calculated', 'M'),
  f('Backtesting', 'Stops/targets intrabar (stop-first conservative)', [M], 'Tested', 'BT', '', 'calculated', 'S'),
  f('Backtesting', 'Position sizing: fixed fraction, volatility target', [], 'Tested', 'BT', '', 'calculated', 'S'),
  f('Backtesting', 'Daily loss limit (risk limit)', [], 'Tested', 'BT', '', 'calculated', 'S'),
  f('Backtesting', 'Exhaustive grid optimiser with heat map', [M], 'Verified', 'BT › Optimise', '', 'calculated', 'M'),
  f('Backtesting', 'Genetic optimiser (seeded)', [M], 'Tested', 'BT › Genetic', '', 'calculated', 'M'),
  f('Backtesting', 'Walk-forward analysis (rolling/anchored, OOS stitching, efficiency)', [M], 'Verified', 'BT › Walk-fwd', '', 'calculated', 'M'),
  f('Backtesting', 'Monte Carlo trade bootstrap', [], 'Verified', 'BT › Monte Carlo', '', 'calculated', 'S'),
  f('Backtesting', 'Benchmark comparison, full metric set, assumption disclosure', [M], 'Verified', 'BT', 'Sharpe, Sortino, Calmar, MDD, PF, win rate, expectancy, payoff, exposure, CVaR.', 'calculated', 'M'),
  f('Backtesting', 'Strategy templates (5) + formula strategies', [M], 'Verified', 'BT', 'MA cross, RSI reversion, Donchian, BB squeeze, CVD trend, VFL rules.', 'calculated', 'M'),
  f('Backtesting', 'Saved runs / strategy versioning & comparison', [M], 'Implemented', 'BT › Runs', '', '—', 'S'),
  f('Backtesting', 'Tick-level / order-book backtesting on recordings', [M, D], 'Verified', 'TBT · quant/tickBacktest.ts', 'Replay engine provides deterministic event stream to build on.', 'recordings', 'XL'),
  f('Backtesting', 'Portfolio-level (multi-asset) backtests', [M], 'Verified', 'PORT', 'One strategy over weighted capital sleeves, optional periodic rebalancing, union timeline, P&L attribution excluding rebalancing transfers, sleeve-return correlation, buy-and-hold benchmark.', 'klines', 'L', { tests: 'portfolio.test.ts' }),
  // ─── replay ───
  f('Replay', 'Record live trades + order book (IndexedDB)', [B, M, D], 'Implemented', 'REPLAY › record', '', 'recorded', 'M'),
  f('Replay', 'Deterministic replay with speed, pause, step, seek', [B, M, D, J], 'Verified', 'REPLAY · data/replay.ts', 'Drives every panel on link group 4.', 'replay', 'L', { tests: 'replay.test.ts' }),
  f('Replay', 'Historical trade-window replay (REST)', [M], 'Verified', 'REPLAY › Historical trades', 'Flagged "trades only — no order-book history".', 'historical trades', 'M'),
  // ─── paper ───
  f('Paper trading', 'Simulated account, positions, P&L, fees', [J, S, M, D], 'Verified', 'PAPER · paper/engine.ts', '', 'simulated', 'L', { tests: 'engines.test.ts › PaperEngine' }),
  f('Paper trading', 'Order types: market, limit, stop, stop-limit; GTC/IOC/FOK; post/reduce-only', [J, S, M], 'Tested', 'PAPER', '', 'simulated', 'M'),
  f('Paper trading', 'Fills by walking live L2 book; queue model for limits', [J, S], 'Verified', 'PAPER', '', 'simulated', 'M'),
  f('Paper trading', 'Brackets / OCO', [S, M, D], 'Tested', 'PAPER › TP/SL', 'TP/SL appear on the first (partial) fill of the entry and grow with it; reduce-only is enforced at fill time, so an exit larger than the position closes it and cancels the rest instead of flipping it.', 'simulated', 'M', { tests: 'engines.test.ts, execPro.test.ts' }),
  f('Paper trading', 'Funding on perps at real funding times', [], 'Tested', 'paper/instance.ts', '', 'simulated', 'S', { tests: 'coverage.test.ts › perpetual funding on the paper account' }),
  f('Paper trading', 'Risk limits (order size, notional, daily loss, margin)', [J], 'Tested', 'PAPER › Account', '', 'simulated', 'S'),
  f('Paper trading', 'Execution log & equity curve', [J], 'Implemented', 'PAPER', '', 'simulated', 'S'),
  f('Paper trading', 'Real-money execution', [S, M, J, D, B], 'Planned', '—', 'Deliberately deprioritised behind analytics & simulation quality.', 'exchange API keys', 'XL'),
  // ─── terminal ───
  f('Terminal', 'Command line with mnemonics (FN, SYMBOL FN)', [BB], 'Verified', 'top bar · workspace/commands.ts', '', '—', 'M', { tests: 'commands.test.ts' }),
  f('Terminal', 'Command palette (Ctrl+K) with recents & favourites', [BB], 'Implemented', 'Ctrl+K', '', '—', 'M'),
  f('Terminal', 'Market monitor (WEI) & heat map (IMAP)', [BB], 'Verified', 'WEI', '', 'Binance REST', 'S'),
  f('Terminal', 'Screener (MOST/EQS analogue)', [BB], 'Verified', 'SCRN', '', 'Binance REST', 'M'),
  f('Terminal', 'News aggregator with search & topic tags (N/TOP/NSE)', [BB, J], 'Verified', 'N', '', 'public RSS (proxy)', 'M', { limits: 'Headlines/summaries only; needs dev/desktop proxy.' }),
  f('Terminal', 'Instrument description (DES)', [BB], 'Implemented', 'DES', '', 'Binance exchangeInfo', 'S'),
  f('Terminal', 'Alerts (price, formula, order-flow, funding) + log, sound, desktop notifications', [BB, B, J, M], 'Tested', 'ALRT', '', 'live', 'M', { tests: 'alertsWiring.test.ts (hooks → rules → hits), alertRules.test.ts' }),
  f('Terminal', 'Economic calendar (ECO)', [BB, J], 'Blocked by external limitation', '—', 'No free CORS-enabled macro calendar with consensus found.', 'paid', 'M'),
  f('Terminal', 'Bloomberg proprietary news, research, chat, fundamentals', [BB], 'Blocked by external limitation', '—', 'Licensed content.', 'licensed', 'XL'),
  // ─── workspace / UX ───
  f('Workspace', 'Split/tab docking layout with drag-and-drop', [M, S, B, BB], 'Tested', 'workspace', 'Drag tabs onto edges (split) or centre (tab).', '—', 'L'),
  f('Workspace', 'Resizable panels', [M, S, BB], 'Implemented', 'gutters', '', '—', 'S'),
  f('Workspace', 'Multiple named workspaces + 5 presets, persistence & restore', [M, S, BB], 'Implemented', 'workspace tabs', 'localStorage persistence.', '—', 'M'),
  f('Workspace', 'Link groups (symbol & crosshair sync)', [M, BB, B], 'Implemented', 'tab colour squares', '', '—', 'M'),
  f('Workspace', 'Pop-out window for multi-monitor', [M, S, BB, B], 'Verified', 'tab menu › Pop out', 'Opens the panel standalone in a new window (native window in the desktop app).', '—', 'M'),
  f('Workspace', 'Workspace import/export (JSON)', [M], 'Tested', 'workspace menu', 'Import validates the file, gives panels and layout nodes fresh ids (no clash with the workspace it came from) and drops tabs that reference missing panels.', '—', 'S', { tests: 'session13.test.ts › workspace import' }),
  f('Data', 'Data provenance registry & diagnostics (DIAG)', [], 'Verified', 'DIAG · status bar · badges', 'Every stream labelled live/historical/reconstructed/calculated/estimated/simulated/replay/unavailable.', '—', 'M'),
  f('Data', 'Binance depth sync with sequence-gap detection & resync', [], 'Verified', 'data/binance.ts · DepthSync', 'Documented snapshot+diff procedure (spot & futures variants).', 'L2', 'M', { tests: 'orderbook.test.ts' }),
  f('Data', 'Reconnecting WebSockets with back-off, fail-over hosts, stale watchdog', [], 'Implemented', 'data/ws.ts', '', '—', 'M'),
  f('Data', 'REST rate limiting & retry (429/418)', [], 'Tested', 'data/ws.ts', '', '—', 'S', { tests: 'coverage.test.ts › REST rate limiter' }),
  f('Data', 'Bybit / OKX streaming connectors (trades, books)', [B], 'Verified', 'data/venues.ts (BYBIT:, OKX:)', 'Bybit orderbook.200 + publicTrade + tickers + liquidations; OKX books (with order counts) + trades + mark/funding; sequence-gap detection with resubscribe.', 'WS', 'L', { tests: 'venues.test.ts' }),
  f('Data', 'Coinbase L2 + matches stream; L3 snapshot polling', [B, D], 'Verified', 'data/venues.ts (COINBASE:) · DOM › MBO', 'Top-50 L2 + matches (maker side inverted to aggressor); every resting order via polled REST level-3 snapshot.', 'L2 + L3 snapshots', 'L', { tests: 'venues.test.ts', limits: 'L3 WebSocket requires auth; snapshots are polled (orders between polls not observed).' }),
  f('Data', 'Generic feed interface & multi-venue instrument registry', [B], 'Tested', 'data/feeds.ts · data/instruments.ts', 'Venue-agnostic sessions: BINANCE, BINANCEF, BYBIT, OKX, COINBASE, AGG ids; sizes normalised to base units.', '—', 'M', { tests: 'venues.test.ts' }),
  f('Order-flow analytics', 'Venue liquidity share (Multibook)', [B], 'Implemented', 'OF dashboard on AGG:', 'Resting size within ±0.5% per venue.', 'L2 multi-venue', 'S'),
  f('Tape', 'Venue-tagged multi-venue tape', [B], 'Verified', 'QR on AGG:', 'Prints from different venues are never merged.', 'trades', 'S'),
  f('Backtesting', 'Tick strategies: stacked-imbalance, absorption fade, sweep+OBI', [M, D], 'Tested', 'TBT', 'Strategies on closed footprint bars and live flow events with decision latency.', 'recordings / historical trades', 'M', { tests: 'tickBacktest.test.ts' }),
  f('Order-flow analytics', 'Large known-order consumption (order-level, Coinbase)', [B, D], 'Tested', 'OF events · HM ◆ · ALRT', 'Public match maker ids joined to the level-3 snapshot: reports how much of a specific large resting order has executed.', 'L3 snapshot + matches', 'M', { tests: 'venues.test.ts', limits: 'Only orders present in the last snapshot are known; needs MBO polling on.' }),
  f('Backtesting', 'Tick-backtest parameter sweep (grid heat map)', [M], 'Tested', 'TBT › Sweep', 'Deterministic re-runs over the same events.', 'recordings / historical trades', 'S', { tests: 'tickBacktest.test.ts' }),
  f('Workspace', 'Optimiser & walk-forward in a Web Worker', [], 'Verified', 'quant/optWorker.ts', 'UI stays responsive during optimisation.', '—', 'S'),
  f('Workspace', 'Desktop shell (Electron) with local server, news proxy, native pop-out windows', [M, S, B, BB], 'Verified', 'npm run desktop · electron/main.cjs', 'Serves dist on 127.0.0.1, allow-listed RSS proxy, external links in system browser.', '—', 'M', { limits: 'No installer/packaging yet; each window runs its own data sessions.' }),
  f('DOM', 'Snapshot column / Quotes Delta (change since the inside last moved)', [J, B], 'Verified', 'DOM › SnapB / SnapA', 'Delta mode nets out executions (Jigsaw Delta); raw mode = displayed size change; filter by minimum change.', 'L2 + trades', 'M', { tests: 'engines.test.ts › DomEngine' }),
  f('DOM', 'Power meters: Trades, Depth, Snapshot', [J, M], 'Verified', 'DOM footer', 'Jigsaw rules: adds to bids + pulls from offers = bullish; pulls from bids + adds to offers = bearish; N levels; reset button.', 'L2 + trades', 'M', { tests: 'engines.test.ts › DomEngine' }),
  f('DOM', 'LTQ (last traded quantity) column', [J, S], 'Verified', 'DOM › LTQ', 'Accumulates consecutive prints at a price; coloured by aggressor.', 'trades', 'S', { tests: 'engines.test.ts › DomEngine' }),
  f('DOM', 'Trades-per-price column (Bookmap STC)', [B], 'Tested', 'DOM › #Tr', '', 'trades', 'S'),
  f('DOM', 'Clear Trades Timer & clear current trades (all / above / below)', [J], 'Tested', 'DOM toolbar ⌫ ⌫↑ ⌫↓ · columns › clear ms', 'A price returning within the timer keeps its count (default 2500 ms).', 'trades', 'S', { tests: 'engines.test.ts › DomEngine' }),
  f('Footprint', 'COT High / COT Low, Δ trades, volume per second stats', [D, S], 'Tested', 'FP › stats', 'DeepCharts Deep Stats values alongside the Sierra-style rows.', 'trades', 'S', { tests: 'footprint.test.ts' }),
  f('Footprint', 'Delta POC per bar', [D], 'Tested', 'FP › ΔPOC', 'Row with the largest |ask − bid| (dashed outline).', 'trades', 'S', { tests: 'footprint.test.ts' }),
  f('Footprint', 'Volume clusters', [D], 'Implemented', 'FP › cluster≥', 'Rows whose volume reaches a threshold are marked.', 'trades', 'S'),
  f('Footprint', 'Imbalance zones: fresh vs triggered (Imbalance Tracker)', [D], 'Tested', 'FP stacked zones', 'Zones extend until a later bar trades through them, then turn dashed and stop.', 'trades', 'S', { tests: 'footprint.test.ts' }),
  f('Footprint', 'Unfinished-auction extension lines', [D, S], 'Tested', 'FP › UA lines', 'Extended until price trades beyond the unfinished high/low.', 'trades', 'S', { tests: 'footprint.test.ts' }),
  f('Order-flow analytics', 'Iceberg refill heuristic (Bookmap Resistance-style)', [B, M], 'Tested', 'OF events · HM ◇', 'Size increases at a passive level within N ms of executions, repeated K times.', 'L2 + trades', 'M', { tests: 'engines.test.ts › Iceberg refill heuristic', limits: 'Market-maker re-quoting produces the same pattern; heuristic.' }),
  f('Backtesting', 'Passive limit entries in tick backtests (queue model, timeout)', [M, J], 'Tested', 'TBT › entry', 'Post-only at the touch ± offset; unfilled entries cancelled after a timeout.', 'recordings / historical trades', 'M', { tests: 'tickBacktest.test.ts' }),
  f('Data', 'Performance benchmark suite', [], 'Tested', 'tests/perf.test.ts', 'Ingest ≈63k events/s; 500k-trade footprint rebuild ≈20 ms; heatmap sample ≈30 µs/column (dev machine).', '—', 'S'),
  f('Workspace', 'Cross-window session sharing (one connection per instrument for all windows)', [M, S, B, BB], 'Verified', 'core/shared.ts · pop-out footer ⇄ shared feed', 'Pop-outs reuse the main window\'s SessionManager, paper account and provenance registry via window.opener; unmount on close releases refs; reload/fallback when the main window reloads or closes. Verified in Electron over CDP.', '—', 'M'),
  f('Workspace', 'Portable desktop build (no installer)', [M, S, B, BB], 'Verified', 'npm run package → release/Veltrix-<os>-<arch>/', 'Copies the installed Electron runtime + built app; no extra dependencies or downloads. Unsigned; no MSI/DMG, icon or auto-update.', '—', 'M', { limits: 'Not code-signed; SmartScreen/Gatekeeper warn on first launch.' }),
  f('Heatmap', 'Spot Multibook with explicit USDT→USD conversion', [B], 'Verified', 'AGGS:<base> · MBS · OF dashboard rate & residual basis', 'Binance spot (USDT, × Coinbase USDT-USD mid, 15 s poll) + Coinbase spot (USD); USDT leg re-bucketed when the rate changes; residual basis shown in bps.', 'L2 multi-venue', 'M', { tests: 'venues.test.ts › spot composite', limits: 'Coinbase level2_batch is top-50 only; venues\' implied rate differs from the quoted one by ~1 bp, so the composite may cross.' }),
  f('Footprint', 'Dynamic POC with ±% envelopes', [D], 'Tested', 'FP › dPOC N', 'POC of the last N bars with ±0.10/0.25/0.50 % envelopes.', 'trades', 'S', { tests: 'deepIndicators.test.ts' }),
  f('Order-flow analytics', 'Divergence Detector (volume / delta at zig-zag swing breaks)', [D, M], 'Tested', 'FP › div · zz rows', 'Price breaks the previous confirmed zig-zag swing while the breaking bar\'s volume and/or delta is weaker than the swing bar\'s; swings used only after confirmation (no look-ahead).', 'trades', 'M', { tests: 'deepIndicators.test.ts', limits: 'Heuristic; DeepCharts\' exact rules are not published.' }),
  f('Order-flow analytics', 'Stop Spotter (threshold rule set)', [D], 'Tested', 'FP › stops · Δ% vol ×prev body imbs', 'All enabled rules must pass: |Δ|/vol, min volume, volume increase vs previous bar, body ticks, consecutive imbalances; body must agree with delta.', 'trades', 'S', { tests: 'deepIndicators.test.ts', limits: 'Heuristic.' }),
  f('Order-flow analytics', 'Imbalance Rejector', [D], 'Tested', 'FP › rejector', 'Diagonal imbalance against the move within N rows of a lookback-bar high/low → reversal marker.', 'trades', 'S', { tests: 'deepIndicators.test.ts', limits: 'Heuristic.' }),
  f('Backtesting', 'Tick-backtest walk-forward (rolling / anchored) on recordings & historical trades', [M], 'Verified', 'TBT › Walk-fwd', 'IS grid on the first two parameters, best by return, tested on the next segment; every run replays from the first event and trades only inside its window.', 'recordings / historical trades', 'M', { tests: 'tickBacktest.test.ts › walk-forward' }),
  f('Backtesting', 'Multi-recording batch runs', [M, J], 'Tested', 'TBT › Batch', 'One configuration over every recording of the instrument; per-recording rows, compounded total, failures isolated.', 'recordings', 'S', { tests: 'tickBacktest.test.ts › batch' }),
  f('Backtesting', 'Tick backtests in a Web Worker (run, sweep, walk-forward, batch) with stop', [], 'Verified', 'quant/tbtWorker.ts · TBT › ■ stop', 'The worker loads and caches the events itself (IndexedDB / REST), so only requests and results cross threads; main-thread fallback.', 'recordings / historical trades', 'M', { tests: 'tbtWorker.test.ts' }),
  f('Workspace', 'End-to-end smoke suite on the real desktop app', [], 'Verified', 'npm run e2e [-- --packaged]', 'Electron over CDP with a throw-away profile, 10 checks: boot, live data, every preset renders, pop-out sharing, paper fill, news proxy, command line (MB ETH), replay download + rewind determinism, no uncaught exceptions.', 'live public data', 'M'),
  f('Order-flow analytics', 'DOM Power (bid vs ask resting size history)', [M], 'Verified', 'DOMP', 'Total bid and ask size within ±x% of mid per recorded book column (asks up, bids down) with the bid − ask delta line; history since the session connected.', 'L2', 'S', { tests: 'engines.test.ts › DOM Power' }),
  f('Profiles', 'TPO poor high / poor low and initial-balance extensions', [S], 'Verified', 'VAP › TPO › poor/IB ext', 'Extreme rows with ≥ 2 TPOs are marked poor; IB extension levels at 50/100/150/200 % of the IB range.', 'trades', 'S', { tests: 'engines.test.ts › Sierra TPO / VbP extras' }),
  f('Profiles', 'Volume-by-price calculation types (total / bid / ask / delta) and mean ± σ bands', [S], 'Tested', 'VAP › Volume/Bid/Ask/Delta · σ', 'Sierra VbP volume bar calculation methods and the volume-weighted mean price with ±1σ/±2σ bands.', 'trades', 'S', { tests: 'engines.test.ts › Sierra TPO / VbP extras' }),
  f('Profiles', 'Peaks & valleys with sensitivity', [S], 'Tested', 'VAP › P/V± rows', 'Sierra VbP peaks/valleys: a row ≥ (≤) every row within ±N rows; 0 keeps the smoothed HVN/LVN.', 'trades', 'S', { tests: 'engines.test.ts › Sierra VbP peaks/valleys' }),
  f('Profiles', 'Swing (zig-zag) profiles', [S, D], 'Verified', 'VAP › Swing · zz %', 'Profile from the last confirmed zig-zag swing high/low to now (Sierra VbP "Based on Zig Zag", DeepCharts Deep Swing Profile).', 'trades', 'S', { tests: 'engines.test.ts › swing start' }),
  f('Profiles', 'Volume-based profile periods (specified volume per profile)', [S], 'Tested', 'VAP › Split › by volume', 'One profile per N base units traded; the last one still filling.', 'trades', 'S', { tests: 'engines.test.ts › volume segments' }),
  f('Footprint', 'Developing POC / value area', [S], 'Verified', 'FP › devVA', 'POC/VAH/VAL of all volume since the UTC day start as of each bar, drawn as step lines.', 'trades', 'S', { tests: 'engines.test.ts › developing POC / VA' }),
  f('Heatmap', 'Big Trades (aggregation window, size tiers)', [M, B], 'Verified', 'HM › bubbles: Big Trades · agg ms · tiers', 'Same price + same aggressor merged within the window; smallest tier filters; circle size by tier; at most 500 drawn (as MotiveWave).', 'trades', 'S', { tests: 'engines.test.ts › Big Trades' }),
  f('Heatmap', 'Depth history: max or last quantity per column', [S, B], 'Implemented', 'HM › last', 'Sierra Market Depth Historical Graph option: show the last sampled size per pixel column instead of the maximum.', 'L2', 'S'),
  f('Backtesting', 'MotiveWave indicator strategies (10)', [M], 'Tested', 'BT / PORT › strategy "MW · …"', 'PSAR, Vortex, Coppock, Elder Ray, Klinger, Center of Gravity, Ease of Movement, VIDYA, Fisher Transform, Three-bar inside bar — rules from docs.motivewave.com; zero line where the docs give no guide levels.', 'klines', 'M', { tests: 'mwStrategies.test.ts (formulas, determinism, no look-ahead)' }),
  f('Charts', 'Vortex, Coppock, Elder Ray, Klinger, Center of Gravity, Ease of Movement, VIDYA, Fisher studies', [M], 'Tested', 'GP › + study', 'Causal implementations used by the MotiveWave strategies.', 'klines', 'S', { tests: 'indicators.test.ts › causality; mwStrategies.test.ts' }),
  f('Replay', 'Jump by number of trades, skip empty periods, 1k×/4k× speed', [S], 'Tested', 'REPLAY › +100tr · skip gaps · speeds', 'Sierra Chart Replay controls: jump N trades, skip gaps ≥ 65 s while playing or stepping.', 'recordings / historical trades', 'S', { tests: 'replay.test.ts' }),
  f('Workspace', 'Zip distribution of the portable build', [], 'Verified', 'npm run package:zip', 'release/Veltrix-<version>-<os>-<arch>.zip via the OS tar (Windows System32 tar.exe; .tar.gz elsewhere).', '—', 'S'),
  f('Order-flow analytics', 'Absorption indicator (Bookmap)', [B], 'Verified', 'HM › absorb · win · A≥ · σ×', 'Volume at one price and side within the window ≥ size; automatic size = σ-multiplier × σ of window volumes over the last 5 min; markers in passive-side colours.', 'trades', 'M', { tests: 'bookmapAddons.test.ts' }),
  f('Order-flow analytics', 'Sweeps indicator (Bookmap)', [B], 'Verified', 'HM › sweeps · S≥ · lv', 'Volume across all prices of one side within the window ≥ size on ≥ N distinct levels; marker spans the swept range with VWAP volume label.', 'trades', 'M', { tests: 'bookmapAddons.test.ts' }),
  f('Order-flow analytics', 'Liquidity Tracker (Bookmap)', [B], 'Verified', 'DOMP › Liquidity Tracker', 'LT = Σ size·2^(−distance/half-life) per side from the touch (published formula), money-units and per-level-average options, imbalance line; history since connect from the recorded book.', 'L2', 'M', { tests: 'bookmapAddons.test.ts', limits: 'Order-size filter needs MBO (not available on crypto MBP feeds).' }),
  f('Order-flow analytics', 'Stops & Icebergs accumulation sub-chart (Bookmap)', [B], 'Tested', 'DOMP › Stops & Icebergs', 'Stop-run and iceberg event volumes accumulated as SUM / EXPONENTIAL / RESET / SLIDING / SAME_SIDE_SUM.', 'L2 + trades', 'M', { tests: 'bookmapAddons.test.ts', limits: 'Events are heuristics on MBP data (Bookmap uses MBO).' }),
  f('Charts', 'Drawing tools: parallel channel, Fibonacci extension, Gann fan, text notes', [M, S], 'Verified', 'GP toolbar ⫽ FibX Gann ✎', 'Channel width fitted to the highs/lows between its points; Fib extension 1–2.618 of A→B; Gann fan 8×1…1×8 from the 1×1 drag; notes anchored at time/price.', 'klines', 'M'),
  f('Backtesting', 'Portfolio strategy parameters and optimisation', [M], 'Verified', 'PORT › params · Optimise', '5 × 5 grid of the first two parameters on the whole portfolio, ranked by portfolio Sharpe, click a row to run it; in-sample warning shown.', 'klines', 'M', { tests: 'portfolio.test.ts › optimisation' }),
  f('Charts', 'Big Trades on the candle chart and footprint', [M], 'Verified', 'GP › big trades · FP › big', 'Same merging/tiers as the heatmap mode, from the trades loaded in the session.', 'trades', 'S'),
  f('Workspace', 'App window / taskbar icon', [], 'Implemented', 'electron/icon.png (scripts/make-icon.mjs)', 'Rasterised from the favicon design without image libraries; the .exe file icon is unchanged (needs rcedit).', '—', 'S'),
  f('Heatmap', 'Liquidity Marker (Bookmap): size changes within 5 s', [B], 'Verified', 'HM › liq marks · top · ≥ · BBO±', 'Rows whose resting size changed ≥ threshold within 5 s (added cyan / removed amber), once per change, top N within the visible prices, filtered near the BBO.', 'L2', 'M', { tests: 'bookmapAddons.test.ts › Liquidity Marker' }),
  f('Heatmap', 'Max Liquidity Levels (Bookmap)', [B], 'Tested', 'HM › max liq N', 'The N largest resting levels highlighted at the right edge.', 'L2', 'S', { tests: 'bookmapAddons.test.ts › max liquidity levels' }),
  f('Heatmap', 'Outside Liquidity (Bookmap)', [B], 'Verified', 'HM › outside', 'Resting ask size above and bid size below the visible range at the left and right edges, with their difference; "no book recorded" where the left edge predates recording.', 'L2', 'S', { tests: 'bookmapAddons.test.ts › outside liquidity', limits: 'Within the recorded ±3 % band.' }),
  f('Charts', 'Drawing editing: select, move, delete', [M, S], 'Verified', 'GP › click / drag / Delete / Esc', 'Hit-testing against the last frame; moves are committed on release; Delete removes the selected drawing and its alert.', 'klines', 'M'),
  f('Terminal', 'Alerts on drawn lines (horizontal, trend ray)', [M, S, B], 'Verified', 'GP › select line › 🔔 alert', 'Price crossing evaluated against the line value at each trade time; follows the line when moved, removed with it; created in the main window only.', 'live', 'M', { tests: 'alertRules.test.ts › line alerts' }),
  f('Terminal', 'Burst alerts with message templates (Bookmap)', [B], 'Tested', 'ALRT › Burst', 'Absorption / sweep / iceberg / stop volume ≥ V within T; templates with ${type} ${symbol} ${exchange} ${sym} ${side} ${size} ${price} ${time} ${N} and ${multi}.', 'trades / flow events', 'M', { tests: 'alertRules.test.ts › burst alerts, templates', limits: 'Iceberg/stop bursts use MBP heuristics; ${multi} aggregation not used (one alert per burst).' }),
  f('Workspace', 'Accessibility: keyboard tabs, radio groups, named regions, live alerts', [], 'Verified', 'tabs ←/→ Enter, Seg arrows, Shift+F10 panel menu', 'Workspace and panel tabs are ARIA tabs reachable by keyboard; segmented controls are radio groups; each panel is a named region; toasts are a polite live region; drawing tools have names and pressed state; reduced-motion respected.', '—', 'M', { limits: 'Canvas contents (heatmap, footprint, charts) are not described to screen readers.' }),
  f('Order-flow analytics', 'Trade Impact (Bookmap) on order-level data', [B], 'Verified', 'HM › impact (Coinbase)', 'All fills of one taker order form a tape, classed by the maker orders hit: fragmented / concentrated / large order survived / consumed (large = level-3 snapshot size ≥ max(p99, 10× median)). OBSERVED from public taker/maker order ids.', 'trades + L3 (Coinbase)', 'M', { tests: 'bookmapAddons.test.ts › Trade Impact', limits: 'Coinbase only (the only free venue with order ids); large-order classes need DOM › MBO polling; orders placed after the last snapshot are unknown.' }),
  f('DOM', 'DOM Pro split profile VPS / VPB / VPD with range reset', [B], 'Verified', 'DOM › columns vps vpb vpd · range N t', 'Sold / bought / delta per price since the last reset; resets when the price range since the reset exceeds N ticks (0 = session).', 'trades', 'S', { tests: 'engines.test.ts › range-reset split profile' }),
  f('DOM', 'Depth highlight ≥ % of average visible depth', [B], 'Verified', 'DOM › hl%', 'In addition to the absolute "hl≥" size.', 'L2', 'S'),
  f('DOM', 'Position in queue (PIQ) for simulated limit orders', [B, J], 'Tested', 'DOM › column piq', 'Displayed size still ahead of each simulated limit order (paper-engine MBP queue model).', 'L2 + trades', 'S', { limits: 'MBP: cancellations ahead are not visible.', tests: 'engines.test.ts › paper limit queue model' }),
  f('Charts', 'Drawing endpoint handles, colours, channel-edge alerts', [M, S], 'Verified', 'GP › drag a handle · colour swatches · 🔔 on a channel', 'Reshape by dragging either endpoint; six colours; a channel alert watches both edges (width frozen when the alert is created, refitted when reshaped).', 'klines', 'M'),
  f('Workspace', 'Accessible data tables for canvas panels', [], 'Verified', 'DOM / VAP / FP / GP / HM › table', 'Real HTML tables with captions and header cells (ladder ±20 ticks, profile rows with POC marked, latest footprint bar, last 30 chart bars with every study value, recorded book every 10 s with depth within ±0.25 %), refreshed every 1–2 s; canvases carry a role and label.', '—', 'M'),
  f('Workspace', 'Soak test (resource use over time)', [], 'Verified', 'node scripts/soak.mjs [min] [--packaged]', 'Samples JS heap, DOM nodes, listeners, main-thread busy fraction and session sizes every 30 s over CDP; CSV + heap-growth slope.', '—', 'S'),
  f('DOM', 'Theo (breakeven) price of the simulated position', [B], 'Tested', 'DOM footer · dashed line', 'Exit price at which the overall P&L on the symbol (realized − fees − funding + open position − taker exit fee) is zero.', 'paper', 'S', { tests: 'engines.test.ts › paper theo price' }),
  f('DOM', 'Click offset and single-click move (simulated orders)', [B], 'Verified', 'DOM › off N t · 1-click move', 'Limit orders N ticks further from the market than the clicked price; with single-click move a new click replaces the working order of the same side and type (cancel + new, queue position lost).', 'paper', 'S'),
  f('Paper trading', 'Trading Statistics (Bookmap): flat-to-flat positions, MAE/MFE, post-trade excursions', [B], 'Verified', 'TSTAT', 'Global P&L, fees, wins/losses/scratches, longs/shorts, orders cancelled; per position: held time, average in/out, max size, fills, P&L, MAE/MFE while open and over N s after exit; CSV export. Excursions are shown only when the loaded trades cover the whole interval.', 'paper + trades', 'M', { tests: 'tradeStats.test.ts' }),
  f('Order-flow analytics', 'MBO Lens (Bookmap Tradermap Pro): order-level filters and transforms', [B], 'Verified', 'MBOL (Coinbase)', 'Size-range and order-age filters, then orders / size / average order size per price, cancelled book (orders that vanished unfilled between level-3 snapshots), distribution of orders by size.', 'L3 snapshots (Coinbase)', 'M', { tests: 'mboLens.test.ts', limits: 'Coinbase only; cancellations are known at snapshot resolution (20 s); no streaming MBO without authentication.' }),
  f('Paper trading', 'Order automation (Bookmap Execution Pro): breakeven, trailing stop, cancel all on flat, resize on scale-out, cancel rest after partial fill', [B], 'Verified', 'PAPER › Account › Order automation', 'Evaluated on every trade / fill. Protective stops move to entry ± M ticks after N ticks in favour, or trail N ticks behind the best price; stops only ever tighten; consecutive moves are merged into one log line. Exit orders shrink to the open position when it is scaled out; a resting entry that fills partially can have its rest cancelled. Settings persist with the account.', 'simulated', 'M', { tests: 'execPro.test.ts', limits: 'Payup (chasing a limit) and VWAP orders not implemented — they would send orders on the user’s behalf with fill behaviour the simulator can only guess.' }),
  f('Terminal', 'Large Trades Alert (Bookmap): whole tapes or individual trades ≥ size', [B, J], 'Verified', 'ALRT › Large trades', 'Tape = all fills of one aggressive order: by taker order id on Coinbase (observed); elsewhere fills with the same side and matching timestamp (reconstructed, labelled). Option to alert on individual trade events instead.', 'trades / L3 ids', 'S', { tests: 'session13.test.ts › Large Trades Alert tracker' }),
];

