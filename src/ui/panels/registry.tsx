import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { PanelState } from '../../workspace/store';

export interface PanelProps {
  p: PanelState;
  update: (patch: Record<string, any>) => void;
}

type C = LazyExoticComponent<ComponentType<PanelProps>> | ComponentType<PanelProps>;

const L = (f: () => Promise<any>, name = 'default') => lazy(() => f().then((m) => ({ default: m[name] })));

export interface PanelDef {
  type: string;
  mnemonic: string;
  title: string;
  group: 'Order flow' | 'Charts' | 'Options' | 'Derivatives' | 'Quant' | 'Terminal' | 'Trading' | 'System';
  desc: string;
  comp: C;
  /** panel needs an instrument symbol (vs a currency or none) */
  symbolKind: 'instrument' | 'currency' | 'none';
}

export const PANELS: PanelDef[] = [
  { type: 'heatmap', mnemonic: 'HM', title: 'Liquidity Heatmap', group: 'Order flow', desc: 'Order-book history heatmap with trade bubbles, BBO, COB, volume strip, flow events', comp: L(() => import('./HeatmapPanel')), symbolKind: 'instrument' },
  { type: 'footprint', mnemonic: 'FP', title: 'Footprint', group: 'Order flow', desc: 'Bid×Ask / delta / volume / profile footprint, all bar types, imbalances, stacked zones, UA, nPOC', comp: L(() => import('./FootprintPanel')), symbolKind: 'instrument' },
  { type: 'dom', mnemonic: 'DOM', title: 'DOM Ladder', group: 'Order flow', desc: 'Depth & sales ladder: pulling/stacking, current/recent traded, volume profile, click-trading (SIM)', comp: L(() => import('./DomPanel')), symbolKind: 'instrument' },
  { type: 'tape', mnemonic: 'QR', title: 'Time & Sales', group: 'Order flow', desc: 'Reconstructed or raw tape with filters, block highlighting, pace of tape', comp: L(() => import('./TapePanel')), symbolKind: 'instrument' },
  { type: 'tick', mnemonic: 'TICK', title: 'Tick / Bid-Ask Chart', group: 'Order flow', desc: 'Every trade against the best bid and best ask lines, by time or one step per trade', comp: L(() => import('./TickPanel')), symbolKind: 'instrument' },
  { type: 'ofstats', mnemonic: 'OF', title: 'Order-Flow Dashboard', group: 'Order flow', desc: 'Pace of tape, market balance, OBI, liquidity sentiment, vol regime, CVD, event log', comp: L(() => import('./OrderFlowStatsPanel')), symbolKind: 'instrument' },
  { type: 'gauge', mnemonic: 'GAUGE', title: 'Speed Gauges', group: 'Order flow', desc: 'Up to four dials: ticks, volume, delta, price change or book imbalance per N seconds, with a one-minute history', comp: L(() => import('./GaugePanel')), symbolKind: 'instrument' },
  { type: 'mstat', mnemonic: 'MSTAT', title: 'Market Statistics', group: 'Order flow', desc: 'Trades by size range, cumulative delta per size class, speed of tape, distribution of bar values', comp: L(() => import('./MarketStatsPanel')), symbolKind: 'instrument' },
  { type: 'dompower', mnemonic: 'DOMP', title: 'DOM Power / Liquidity Tracker', group: 'Order flow', desc: 'Sub-charts since connect: DOM Power (MotiveWave), Liquidity Tracker and Stops & Icebergs accumulation (Bookmap)', comp: L(() => import('./DomPowerPanel')), symbolKind: 'instrument' },
  { type: 'mbolens', mnemonic: 'MBOL', title: 'MBO Lens (order-level filters)', group: 'Order flow', desc: 'Coinbase market-by-order: size and order-age filters, orders/size/average per price, cancelled book, size distribution (Bookmap Tradermap Pro)', comp: L(() => import('./MboLensPanel')), symbolKind: 'instrument' },
  { type: 'xven', mnemonic: 'XVEN', title: 'Venue Lens', group: 'Order flow', desc: 'One asset on eleven venues in USD: premium against the composite, spread, depth, taker flow, spot against perpetual delta, which venue moves first; Coinbase and Korea premium history', comp: L(() => import('./VenueLensPanel'), 'VenueLensPanel'), symbolKind: 'instrument' },
  { type: 'profile', mnemonic: 'VAP', title: 'Volume Profile / TPO', group: 'Order flow', desc: 'Volume, delta and TPO market profile with POC/VA/HVN/LVN/IB/single prints', comp: L(() => import('./ProfilePanel')), symbolKind: 'instrument' },
  { type: 'chart', mnemonic: 'GP', title: 'Chart', group: 'Charts', desc: 'Candles/OHLC/line/Heikin-Ashi/Renko, 140+ studies, harmonic, Elliott and fair-value-gap patterns, comparison, VFL custom studies, drawings', comp: L(() => import('./ChartPanel')), symbolKind: 'instrument' },
  { type: 'omon', mnemonic: 'OMON', title: 'Option Monitor', group: 'Options', desc: 'Deribit options chain with Greeks, IV, OI, P/C, max pain', comp: L(() => import('./OptionsPanels'), 'OptionChainPanel'), symbolKind: 'currency' },
  { type: 'ovdv', mnemonic: 'OVDV', title: 'Volatility', group: 'Options', desc: 'IV smile, term structure, 25Δ RR/BF, surface, DVOL IV rank/percentile', comp: L(() => import('./OptionsPanels'), 'VolPanel'), symbolKind: 'currency' },
  { type: 'gex', mnemonic: 'GEX', title: 'Gamma Exposure', group: 'Options', desc: 'GEX/DEX/vanna/charm by strike, gamma flip, OI distribution — explicit dealer assumptions', comp: L(() => import('./OptionsPanels'), 'GexPanel'), symbolKind: 'currency' },
  { type: 'oflow', mnemonic: 'OFLOW', title: 'Options Flow', group: 'Options', desc: 'Live options trades, premium, size/OI, block flags, unusual-activity score', comp: L(() => import('./OptionsPanels'), 'OptionsFlowPanel'), symbolKind: 'currency' },
  { type: 'osb', mnemonic: 'OSB', title: 'Option Strategy Builder', group: 'Options', desc: 'Multi-leg payoff, scenario (time/IV), position Greeks, break-evens', comp: L(() => import('./OptionsPanels'), 'StrategyBuilderPanel'), symbolKind: 'currency' },
  { type: 'ovme', mnemonic: 'OVME', title: 'Option Calculator', group: 'Options', desc: 'Price, Greeks, implied volatility, probabilities and profit grid of one option', comp: L(() => import('./VolLabPanels'), 'OptionCalcPanel'), symbolKind: 'currency' },
  { type: 'cone', mnemonic: 'CONE', title: 'Volatility Cone', group: 'Options', desc: 'Realised-volatility cone against implied, volatility premium, probabilities implied by option prices', comp: L(() => import('./VolLabPanels'), 'VolConePanel'), symbolKind: 'currency' },
  { type: 'deriv', mnemonic: 'DERIV', title: 'Derivatives', group: 'Derivatives', desc: 'Funding, OI, long/short, taker ratio, basis, liquidations, cross-exchange comparison', comp: L(() => import('./TerminalPanels'), 'DerivativesPanel'), symbolKind: 'instrument' },
  { type: 'wei', mnemonic: 'WEI', title: 'Market Monitor', group: 'Terminal', desc: 'Majors monitor & heat map (IMAP)', comp: L(() => import('./TerminalPanels'), 'MarketMonitorPanel'), symbolKind: 'none' },
  { type: 'scrn', mnemonic: 'SCRN', title: 'Screener', group: 'Terminal', desc: 'Filter all USDT markets by change, volume, funding; sortable (MOST)', comp: L(() => import('./TerminalPanels'), 'ScreenerPanel'), symbolKind: 'none' },
  { type: 'scan', mnemonic: 'SCAN', title: 'Market Scanner', group: 'Charts', desc: 'Scan many markets and bar sizes for study conditions, harmonic patterns or Elliott counts; repeat and alert', comp: L(() => import('./ScanPanel')), symbolKind: 'none' },
  { type: 'hp', mnemonic: 'HP', title: 'Historical Prices', group: 'Terminal', desc: 'Open, high, low, close, volume and delta table with CSV export', comp: L(() => import('./MarketPanels'), 'HistPricePanel'), symbolKind: 'instrument' },
  { type: 'seag', mnemonic: 'SEAG', title: 'Seasonality', group: 'Quant', desc: 'Returns by month, year path, weekday and hour, with sample sizes and t-statistics', comp: L(() => import('./MarketPanels'), 'SeasonalityPanel'), symbolKind: 'instrument' },
  { type: 'btmm', mnemonic: 'BTMM', title: 'Rates Monitor', group: 'Derivatives', desc: 'Futures basis curve and annualised funding across exchanges', comp: L(() => import('./MarketPanels'), 'RatesPanel'), symbolKind: 'none' },
  { type: 'emi', mnemonic: 'EMI', title: 'Exchange Volumes', group: 'Terminal', desc: '24-hour volume and price of an asset on each exchange', comp: L(() => import('./MarketPanels'), 'ExchangeVolumePanel'), symbolKind: 'instrument' },
  { type: 'fxc', mnemonic: 'FXC', title: 'Cross Rates', group: 'Terminal', desc: 'Matrix of cross rates and relative 24-hour change', comp: L(() => import('./MarketPanels'), 'CrossRatePanel'), symbolKind: 'none' },
  { type: 'mov', mnemonic: 'MOV', title: 'Market Movers', group: 'Terminal', desc: 'Which assets contribute most to the volume-weighted market move', comp: L(() => import('./MarketPanels'), 'MoversPanel'), symbolKind: 'none' },
  { type: 'eco', mnemonic: 'ECO', title: 'Calendar', group: 'Terminal', desc: 'Economic releases this week and option expiries', comp: L(() => import('./MarketPanels'), 'CalendarPanel'), symbolKind: 'none' },
  { type: 'ctx', mnemonic: 'CTX', title: 'Market Context', group: 'Terminal', desc: 'Fear & Greed, crypto market cap and dominance, stablecoin supply, Bitcoin fees and hashrate, macro markets with their correlation to BTC, US Treasury curve', comp: L(() => import('./ContextPanel'), 'ContextPanel'), symbolKind: 'none' },
  { type: 'news', mnemonic: 'N', title: 'News', group: 'Terminal', desc: 'Crypto news aggregator with search and topic tags (TOP / NSE)', comp: L(() => import('./TerminalPanels'), 'NewsPanel'), symbolKind: 'none' },
  { type: 'des', mnemonic: 'DES', title: 'Instrument Description', group: 'Terminal', desc: 'Contract specification and data streams for an instrument', comp: L(() => import('./TerminalPanels'), 'DescriptionPanel'), symbolKind: 'instrument' },
  { type: 'quant', mnemonic: 'QNT', title: 'Quant Research', group: 'Quant', desc: 'Return distributions, moments, VaR/CVaR, Hurst, ACF, realised-vol estimators, CSV export', comp: L(() => import('./QuantPanels'), 'QuantResearchPanel'), symbolKind: 'instrument' },
  { type: 'corr', mnemonic: 'CORR', title: 'Correlation / COMP', group: 'Quant', desc: 'Correlation matrix, betas, normalised comparison, rolling correlation', comp: L(() => import('./QuantPanels'), 'CorrelationPanel'), symbolKind: 'none' },
  { type: 'pair', mnemonic: 'PAIR', title: 'Pairs', group: 'Quant', desc: 'Hedge ratio, cointegration test, z-score and spread back-test of two instruments', comp: L(() => import('./LabPanels'), 'PairsPanel'), symbolKind: 'none' },
  { type: 'volf', mnemonic: 'VOLF', title: 'Volatility Forecast', group: 'Quant', desc: 'GARCH volatility forecast, simulated price range, forecast accuracy out of sample', comp: L(() => import('./LabPanels'), 'VolForecastPanel'), symbolKind: 'instrument' },
  { type: 'alloc', mnemonic: 'ALLOC', title: 'Portfolio Weights', group: 'Quant', desc: 'Minimum variance, risk parity, best Sharpe: frontier, walk-forward test, common factors', comp: L(() => import('./LabPanels'), 'AllocPanel'), symbolKind: 'none' },
  { type: 'evnt', mnemonic: 'EVNT', title: 'Event Study', group: 'Quant', desc: 'What price did after every time a formula was true, against all bars', comp: L(() => import('./LabPanels'), 'EventStudyPanel'), symbolKind: 'instrument' },
  { type: 'script', mnemonic: 'SCRIPT', title: 'Scripts', group: 'Quant', desc: 'Write JavaScript against live trades, book and bars: own lines, marks and simulated orders', comp: L(() => import('./ScriptPanel')), symbolKind: 'instrument' },
  { type: 'sheet', mnemonic: 'SHEET', title: 'Spreadsheet', group: 'Quant', desc: 'Spreadsheet with live prices, history, study values and the simulated account in its formulas', comp: L(() => import('./SheetPanel')), symbolKind: 'none' },
  { type: 'bt', mnemonic: 'BT', title: 'Backtest Lab', group: 'Quant', desc: 'Event-driven backtests with costs/funding, optimiser, genetic, walk-forward, Monte Carlo, run comparison', comp: L(() => import('./QuantPanels'), 'BacktestPanel'), symbolKind: 'instrument' },
  { type: 'port', mnemonic: 'PORT', title: 'Portfolio Backtest', group: 'Quant', desc: 'One strategy over several assets: weighted sleeves, rebalancing, contributions, correlation of sleeve returns, buy-and-hold benchmark', comp: L(() => import('./PortfolioPanel')), symbolKind: 'none' },
  { type: 'tbt', mnemonic: 'TBT', title: 'Tick Backtest', group: 'Quant', desc: 'Event-driven backtests on recordings or historical trades: footprint/flow signals, latency, paper-engine fills', comp: L(() => import('./TickBacktestPanel')), symbolKind: 'instrument' },
  { type: 'study', mnemonic: 'STUDY', title: 'Study Editor (VFL)', group: 'Quant', desc: 'Write custom indicators in the Veltrix Formula Language and push them to charts', comp: L(() => import('./QuantPanels'), 'StudyEditorPanel'), symbolKind: 'instrument' },
  { type: 'paper', mnemonic: 'PAPER', title: 'Paper Trading', group: 'Trading', desc: 'Simulated orders, brackets/OCO, positions, fills, fees, funding, risk limits', comp: L(() => import('./WorkflowPanels'), 'PaperPanel'), symbolKind: 'instrument' },
  { type: 'tstat', mnemonic: 'TSTAT', title: 'Trading Statistics', group: 'Trading', desc: 'Simulated positions flat-to-flat: P&L, win/loss/scratch, MAE/MFE and post-trade MAE/MFE, CSV export (Bookmap Trading Statistics)', comp: L(() => import('./TradeStatsPanel')), symbolKind: 'none' },
  { type: 'journal', mnemonic: 'JRNL', title: 'Trade Journal', group: 'Trading', desc: 'Journal with hashtags, playbook, calendar, dashboard, drill-down and what-if rules; simulated trades or an imported fills file', comp: L(() => import('./JournalPanel')), symbolKind: 'none' },
  { type: 'alerts', mnemonic: 'ALRT', title: 'Alerts', group: 'Trading', desc: 'Price, formula, order-flow event and funding alerts with log', comp: L(() => import('./WorkflowPanels'), 'AlertsPanel'), symbolKind: 'none' },
  { type: 'replay', mnemonic: 'REPLAY', title: 'Record & Replay', group: 'System', desc: 'Record live trades+book, replay deterministically, or load historical trade windows', comp: L(() => import('./WorkflowPanels'), 'ReplayPanel'), symbolKind: 'none' },
  { type: 'diag', mnemonic: 'DIAG', title: 'Data Diagnostics', group: 'System', desc: 'Provenance of every stream: source, type, precision, coverage, status, gaps, limitations', comp: L(() => import('./WorkflowPanels'), 'DiagnosticsPanel'), symbolKind: 'none' },
  { type: 'help', mnemonic: 'HELP', title: 'Features & Help', group: 'System', desc: 'Feature parity matrix vs. the six reference platforms, commands, shortcuts', comp: L(() => import('./WorkflowPanels'), 'FeatureRegistryPanel'), symbolKind: 'none' },
];

export const PANEL_BY_TYPE = Object.fromEntries(PANELS.map((p) => [p.type, p]));
export const PANEL_BY_MNEMONIC = Object.fromEntries(PANELS.map((p) => [p.mnemonic, p]));
