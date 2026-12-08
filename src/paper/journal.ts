/**
 * Trade journal (Jigsaw Journalytix: journal with hashtags, playbook, dashboard, "Profit Seeker" drill-down and
 * what-if rules — functional equivalent, research/JIGSAW_RESEARCH.md). Trades are flat-to-flat positions of the
 * simulated account, or of a fills file the user imports. Pure functions first, the stored journal last.
 */
import type { Fill } from './engine';
import { positionStats, type RangeFn } from './tradeStats';

export interface JTrade {
  id: string;
  source: 'sim' | 'import';
  symbol: string;
  side: 1 | -1;
  entryT: number;
  exitT: number;
  avgEntry: number;
  avgExit: number;
  size: number;
  /** after fees */
  pnl: number;
  fees: number;
  /** price units; null when the trades in between were not seen */
  mae: number | null;
  mfe: number | null;
  note: string;
  setup: string;
}

/** hashtags in a note, lower case, without repeats */
export const tagsOf = (note: string): string[] => [...new Set((note.match(/#[\p{L}\p{N}_-]+/gu) ?? []).map((t) => t.slice(1).toLowerCase()))];

/** local calendar day, "2026-12-08" */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** local Monday of the week */
export function weekKey(t: number): string {
  const d = new Date(t);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dayKey(d.getTime());
}

export interface JStats {
  n: number;
  pnl: number;
  fees: number;
  wins: number;
  losses: number;
  winPct: number;
  avgWin: number;
  avgLoss: number;
  /** gross profit / gross loss */
  profitFactor: number;
  /** average win / average loss */
  payoff: number;
  expectancy: number;
  /** t-statistic of the average result: below about 2 it cannot be told from luck */
  t: number;
  best: number;
  worst: number;
  maxDd: number;
  streakW: number;
  streakL: number;
  holdWin: number;
  holdLoss: number;
}
const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);

export function journalStats(trades: JTrade[]): JStats {
  const ts = [...trades].sort((a, b) => a.exitT - b.exitT);
  const eps = 1e-9;
  const W = ts.filter((x) => x.pnl > eps),
    L = ts.filter((x) => x.pnl < -eps);
  let eq = 0,
    peak = 0,
    dd = 0,
    sw = 0,
    sl = 0,
    mw = 0,
    ml = 0;
  for (const x of ts) {
    eq += x.pnl;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
    sw = x.pnl > eps ? sw + 1 : 0;
    sl = x.pnl < -eps ? sl + 1 : 0;
    mw = Math.max(mw, sw);
    ml = Math.max(ml, sl);
  }
  const p = ts.map((x) => x.pnl);
  const m = mean(p);
  const sd = p.length > 2 ? Math.sqrt(p.reduce((a, b) => a + (b - m) ** 2, 0) / (p.length - 1)) : NaN;
  const gp = W.reduce((a, x) => a + x.pnl, 0),
    gl = -L.reduce((a, x) => a + x.pnl, 0);
  const aw = mean(W.map((x) => x.pnl)),
    al = mean(L.map((x) => x.pnl));
  return {
    n: ts.length,
    pnl: eq,
    fees: ts.reduce((a, x) => a + x.fees, 0),
    wins: W.length,
    losses: L.length,
    winPct: ts.length ? W.length / ts.length : NaN,
    avgWin: aw,
    avgLoss: al,
    profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : NaN,
    payoff: aw / -al,
    expectancy: m,
    t: sd > 0 ? m / (sd / Math.sqrt(p.length)) : NaN,
    best: p.length ? Math.max(...p) : NaN,
    worst: p.length ? Math.min(...p) : NaN,
    maxDd: dd,
    streakW: mw,
    streakL: ml,
    holdWin: mean(W.map((x) => x.exitT - x.entryT)),
    holdLoss: mean(L.map((x) => x.exitT - x.entryT)),
  };
}

// ── drill-down ──────────────────────────────────────────────────────────────
export const DIMS = {
  symbol: (x: JTrade) => [x.symbol.split(':').pop()!],
  side: (x: JTrade) => [x.side > 0 ? 'long' : 'short'],
  result: (x: JTrade) => [x.pnl > 1e-9 ? 'winner' : x.pnl < -1e-9 ? 'loser' : 'scratch'],
  weekday: (x: JTrade) => [['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(x.entryT).getDay()]],
  hour: (x: JTrade) => [`${String(new Date(x.entryT).getHours()).padStart(2, '0')}:00`],
  held: (x: JTrade) => {
    const m = (x.exitT - x.entryT) / 60_000;
    return [m < 1 ? 'under 1 min' : m < 5 ? '1–5 min' : m < 30 ? '5–30 min' : m < 240 ? '30 min – 4 h' : 'over 4 h'];
  },
  tag: (x: JTrade) => {
    const t = tagsOf(x.note);
    return t.length ? t.map((y) => '#' + y) : ['no tag'];
  },
  setup: (x: JTrade) => [x.setup || 'no setup'],
  source: (x: JTrade) => [x.source === 'sim' ? 'simulated' : 'imported'],
  day: (x: JTrade) => [dayKey(x.exitT)],
} as const;
export type Dim = keyof typeof DIMS;
export type Filters = Partial<Record<Dim, string[]>>;

/** several values of one dimension are alternatives; different dimensions all apply */
export const filterTrades = (trades: JTrade[], f: Filters): JTrade[] =>
  trades.filter((x) => (Object.entries(f) as [Dim, string[]][]).every(([d, vs]) => !vs?.length || DIMS[d](x).some((v) => vs.includes(v))));

export interface Group {
  key: string;
  n: number;
  pnl: number;
  winPct: number;
  avg: number;
}
/** totals per value; a trade with several tags counts under each of them */
export function groupBy(trades: JTrade[], d: Dim): Group[] {
  const g = new Map<string, JTrade[]>();
  for (const x of trades) for (const k of DIMS[d](x)) g.set(k, [...(g.get(k) ?? []), x]);
  const out = [...g].map(([key, v]) => ({ key, n: v.length, pnl: v.reduce((a, x) => a + x.pnl, 0), winPct: v.filter((x) => x.pnl > 1e-9).length / v.length, avg: mean(v.map((x) => x.pnl)) }));
  const order = d === 'weekday' ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : d === 'held' ? ['under 1 min', '1–5 min', '5–30 min', '30 min – 4 h', 'over 4 h'] : null;
  return out.sort(order ? (a, b) => order.indexOf(a.key) - order.indexOf(b.key) : d === 'hour' || d === 'day' ? (a, b) => (a.key < b.key ? -1 : 1) : (a, b) => b.pnl - a.pnl);
}

// ── what-if rules ───────────────────────────────────────────────────────────
export interface Rules {
  /** USD, 0 = off */
  dayLoss: number;
  weekLoss: number;
  oneLoss: number;
  dayTarget: number;
  /** losing trades per day */
  losers: number;
  /** consecutive losing trades within a day */
  inRow: number;
  /** trades per day */
  maxTrades: number;
}
export const NO_RULES: Rules = { dayLoss: 0, weekLoss: 0, oneLoss: 0, dayTarget: 0, losers: 0, inRow: 0, maxTrades: 0 };

/**
 * Which trades would not have been taken. A rule fires when a trade CLOSES; every trade entered after that moment,
 * until the end of the day (week for the weekly rule), is dropped. Dropped trades neither fire rules nor count.
 * (It says what following the rule would have changed in this history, not what it will do.)
 */
export function whatIf(trades: JTrade[], r: Rules): { kept: JTrade[]; dropped: JTrade[] } {
  const kept: JTrade[] = [],
    dropped: JTrade[] = [];
  const open: JTrade[] = [];
  const day = new Map<string, { pnl: number; losers: number; row: number; entries: number; stop: number }>();
  const week = new Map<string, { pnl: number; stop: number }>();
  const D = (k: string) => day.get(k) ?? (day.set(k, { pnl: 0, losers: 0, row: 0, entries: 0, stop: Infinity }), day.get(k)!);
  const Wk = (k: string) => week.get(k) ?? (week.set(k, { pnl: 0, stop: Infinity }), week.get(k)!);
  const close = (x: JTrade) => {
    const d = D(dayKey(x.exitT)),
      w = Wk(weekKey(x.exitT));
    d.pnl += x.pnl;
    w.pnl += x.pnl;
    if (x.pnl < 0) (d.losers++, d.row++);
    else if (x.pnl > 0) d.row = 0;
    if ((r.dayLoss > 0 && d.pnl <= -r.dayLoss) || (r.dayTarget > 0 && d.pnl >= r.dayTarget) || (r.oneLoss > 0 && x.pnl <= -r.oneLoss) || (r.losers > 0 && d.losers >= r.losers) || (r.inRow > 0 && d.row >= r.inRow)) d.stop = Math.min(d.stop, x.exitT);
    if (r.weekLoss > 0 && w.pnl <= -r.weekLoss) w.stop = Math.min(w.stop, x.exitT);
  };
  for (const x of [...trades].sort((a, b) => a.entryT - b.entryT)) {
    open.sort((a, b) => a.exitT - b.exitT);
    while (open.length && open[0].exitT <= x.entryT) close(open.shift()!);
    const d = D(dayKey(x.entryT));
    if (x.entryT >= d.stop || x.entryT >= Wk(weekKey(x.entryT)).stop || (r.maxTrades > 0 && d.entries >= r.maxTrades)) {
      dropped.push(x);
      continue;
    }
    d.entries++;
    kept.push(x);
    open.push(x);
  }
  return { kept, dropped };
}

// ── fills import ────────────────────────────────────────────────────────────
/** split one CSV text into rows (quotes, CRLF, comma / semicolon / tab) */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const first = t.slice(0, t.indexOf('\n') < 0 ? undefined : t.indexOf('\n'));
  const sep = [',', ';', '\t'].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [],
    f = '',
    q = false;
  const end = () => (row.push(f.trim()), (f = ''));
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') (f += '"', i++);
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"' && !f.trim()) (q = true), (f = '');
    else if (c === sep) end();
    else if (c === '\n') {
      end();
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else if (c !== '\r') f += c;
  }
  end();
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

const num = (s: string | undefined) => {
  const v = parseFloat((s ?? '').replace(/[^0-9.eE+-]/g, ''));
  return Number.isFinite(v) ? v : NaN;
};

/**
 * Fills from an exchange's or platform's trade-history CSV. Columns are found by name (time/date, symbol/pair/market,
 * side, price, quantity/size/amount/executed, fee/commission). Times without a zone are read as UTC — exchanges export
 * UTC. Unreadable rows are counted, not guessed.
 */
export function parseFills(text: string): { fills: Fill[]; bad: number; columns: Record<string, string> } {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('The file has no rows');
  const head = rows[0].map((h) => h.toLowerCase());
  const find = (...res: RegExp[]) => {
    for (const re of res) {
      const i = head.findIndex((h) => re.test(h));
      if (i >= 0) return i;
    }
    return -1;
  };
  const col = {
    time: find(/^(date|time)/, /time|date/),
    symbol: find(/^(symbol|pair|market|contract|instrument|product)/, /symbol|pair|instrument/),
    side: find(/^side/, /side|direction|^type$|b\/s/),
    price: find(/^(fill |filled |exec[a-z]* )?price/, /avg.*price|price/),
    qty: find(/^(quantity|qty|size|contracts)/, /quantity|qty|filled|executed|size/, /^amount/),
    fee: find(/^fee(?!.*(coin|asset|currency))/, /commission|fee(?!.*(coin|asset|currency))/),
  };
  const missing = (['time', 'symbol', 'side', 'price', 'qty'] as const).filter((k) => col[k] < 0);
  if (missing.length) throw new Error(`No column found for: ${missing.join(', ')}. The first row must name the columns.`);
  const fills: Fill[] = [];
  let bad = 0;
  rows.slice(1).forEach((r, i) => {
    const raw = r[col.time] ?? '';
    const n = /^\d{10,13}$/.test(raw) ? +raw * (raw.length === 10 ? 1000 : 1) : Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z');
    const ts = Number.isFinite(n) ? n : Date.parse(raw + ' UTC');
    const s = (r[col.side] ?? '').toLowerCase();
    const side = /^(b|buy|long|bid)/.test(s) || /\bbuy\b/.test(s) ? 'buy' : /^(s|sell|short|ask)/.test(s) || /\bsell\b/.test(s) ? 'sell' : null;
    const price = num(r[col.price]),
      qty = Math.abs(num(r[col.qty])),
      fee = col.fee >= 0 ? num(r[col.fee]) : 0;
    if (!Number.isFinite(ts) || !side || !(price > 0) || !(qty > 0) || !r[col.symbol]) return void bad++;
    fills.push({ id: i, orderId: 0, ts, symbol: r[col.symbol].toUpperCase(), side, qty, price, fee: Number.isFinite(fee) ? Math.abs(fee) : 0, liquidity: 'taker', realized: 0 });
  });
  // exports are often newest first: equal times then have to be replayed in reverse
  if (fills.length > 1 && fills[0].ts > fills[fills.length - 1].ts) fills.reverse().forEach((f, i) => (f.id = i));
  return { fills, bad, columns: Object.fromEntries(Object.entries(col).map(([k, i]) => [k, i < 0 ? '' : rows[0][i]])) };
}

// ── the stored journal ──────────────────────────────────────────────────────
export interface DayNote {
  plan: string;
  review: string;
}
export interface Setup {
  name: string;
  rules: string;
}
export interface JournalData {
  trades: JTrade[];
  days: Record<string, DayNote>;
  setups: Setup[];
  /** trades the user removed: they must not come back with the next sync */
  removed: string[];
}

export class Journal {
  trades: JTrade[] = [];
  days: Record<string, DayNote> = {};
  setups: Setup[] = [];
  removed: string[] = [];
  version = 0;

  constructor(private save: (d: JournalData) => void = () => {}) {}

  private changed() {
    this.version++;
    this.save({ trades: this.trades, days: this.days, setups: this.setups, removed: this.removed });
  }
  load(d: Partial<JournalData> | null) {
    if (!d) return;
    this.trades = (Array.isArray(d.trades) ? d.trades : []).filter((x) => x && typeof x.id === 'string' && Number.isFinite(x.pnl) && Number.isFinite(x.entryT));
    this.days = d.days && typeof d.days === 'object' ? d.days : {};
    this.setups = Array.isArray(d.setups) ? d.setups.filter((s) => s && s.name) : [];
    this.removed = Array.isArray(d.removed) ? d.removed : [];
    this.version++;
  }

  /**
   * Add the closed positions found in these fills. Trades already in the journal are left alone, also when the same
   * history arrives again with more rows (an overlap in time on the same symbol and source is the same trade).
   */
  addFills(fills: Fill[], source: JTrade['source'], range: RangeFn = () => null, now = Date.now()): number {
    const have = new Map<string, JTrade[]>();
    for (const x of this.trades) if (x.source === source) have.set(x.symbol, [...(have.get(x.symbol) ?? []), x]);
    let n = 0;
    for (const p of positionStats(fills, range, 0, now)) {
      if (p.open) continue;
      const id = `${source}|${p.symbol}|${p.entryT}|${p.exitT}|${p.side}|${p.fills}`;
      if (this.removed.includes(id) || have.get(p.symbol)?.some((x) => x.id === id || (p.entryT < x.exitT && x.entryT < p.exitT))) continue;
      this.trades.push({ id, source, symbol: p.symbol, side: p.side, entryT: p.entryT, exitT: p.exitT, avgEntry: p.avgEntry, avgExit: p.avgExit, size: p.maxSize, pnl: p.pnl, fees: p.fees, mae: Number.isFinite(p.mae) ? p.mae : null, mfe: Number.isFinite(p.mfe) ? p.mfe : null, note: '', setup: '' });
      n++;
    }
    if (n) {
      this.trades.sort((a, b) => a.exitT - b.exitT);
      this.changed();
    }
    return n;
  }
  edit(id: string, patch: Partial<Pick<JTrade, 'note' | 'setup'>>) {
    const x = this.trades.find((t) => t.id === id);
    if (!x) return;
    Object.assign(x, patch);
    this.changed();
  }
  remove(ids: string[]) {
    this.trades = this.trades.filter((t) => !ids.includes(t.id));
    this.removed = [...new Set([...this.removed, ...ids])];
    this.changed();
  }
  setDay(key: string, patch: Partial<DayNote>) {
    const d = { ...(this.days[key] ?? { plan: '', review: '' }), ...patch };
    if (d.plan || d.review) this.days[key] = d;
    else delete this.days[key];
    this.changed();
  }
  setSetups(s: Setup[]) {
    this.setups = s;
    this.changed();
  }
  /** trades nobody has written about yet, newest first */
  queue(): JTrade[] {
    return this.trades.filter((t) => !t.note.trim()).reverse();
  }
}
