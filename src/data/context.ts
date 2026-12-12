/**
 * Market context from free public sources, for the CTX panel. Every fetch is cached in memory (and the slow ones in
 * localStorage, so the panel has figures at once after a restart) and every source is registered in DIAG.
 *  - Fear & Greed index: alternative.me (daily, CORS)
 *  - Crypto market cap, volume, dominance: CoinGecko /global (public, rate-limited: at most every 5 min)
 *  - Stablecoin supply: DefiLlama stablecoins (daily, CORS)
 *  - Bitcoin network: mempool.space (fees, mempool, hashrate, difficulty adjustment; CORS)
 *  - Macro: Yahoo Finance chart endpoint through the local data relay (unofficial, no key; daily closes)
 *  - US Treasury par yield curve: treasury.gov daily CSV through the local data relay
 */
import { klines } from './binance';
import { provenance } from './provenance';
import { getJSON, getText } from './ws';
import { corrAt } from '../engines/venueLens';

const DAY = 86_400_000;

function cached<T>(key: string, ttlMs: number, load: () => Promise<T>, persist = false): () => Promise<T> {
  let mem: { at: number; p: Promise<T> } | null = null;
  return () => {
    if (mem && Date.now() - mem.at < ttlMs) return mem.p;
    if (!mem && persist) {
      try {
        const c = JSON.parse(localStorage.getItem(`veltrix.ctx.${key}`) ?? 'null');
        if (c && Date.now() - c.at < ttlMs) {
          mem = { at: c.at, p: Promise.resolve(c.v as T) };
          return mem.p;
        }
      } catch {
        /* no storage (tests) */
      }
    }
    const p = load();
    mem = { at: Date.now(), p };
    p.then((v) => {
      if (!persist) return;
      try {
        localStorage.setItem(`veltrix.ctx.${key}`, JSON.stringify({ at: Date.now(), v }));
      } catch {
        /* full or no storage */
      }
    }).catch(() => (mem = null));
    return p;
  };
}

function reg(key: string, source: string, dataType: string, kind: 'delayed' | 'historical', freq: string, limitations: string[]) {
  provenance.register({ key, source, exchange: '—', instrument: 'market context', dataType, kind, tsPrecision: kind === 'historical' ? 'day' : 's', updateFrequency: freq, coverage: kind === 'historical' ? 'history' : 'latest', limitations });
}

// ───────── sentiment ─────────
export interface FngPoint {
  t: number;
  v: number;
  label: string;
}
export const fearGreed = cached(
  'fng',
  3_600_000,
  async (): Promise<FngPoint[]> => {
    reg('CTX:fng', 'alternative.me Fear & Greed Index API', 'Crypto Fear & Greed index (0-100)', 'historical', 'daily', ['a composite of volatility, momentum, social media, dominance and trends published by alternative.me; its weights are theirs']);
    const j = await getJSON<any>('https://api.alternative.me/fng/?limit=400');
    provenance.tick('CTX:fng');
    return (j.data ?? []).map((x: any) => ({ t: +x.timestamp * 1000, v: +x.value, label: String(x.value_classification) })).sort((a: FngPoint, b: FngPoint) => a.t - b.t);
  },
  true,
);

// ───────── market ─────────
export interface CryptoGlobal {
  mcap: number;
  vol: number;
  btcDom: number;
  ethDom: number;
  mcapChg24h: number;
  coins: number;
  at: number;
}
export const cryptoGlobal = cached(
  'global',
  300_000,
  async (): Promise<CryptoGlobal> => {
    reg('CTX:global', 'CoinGecko public API /global', 'Total crypto market cap, volume, dominance', 'delayed', 'every 5 min', ['CoinGecko\'s own coverage and prices', 'the public API is rate-limited; Veltrix asks at most every 5 min']);
    const d = (await getJSON<any>('https://api.coingecko.com/api/v3/global', { retries: 1 })).data;
    provenance.tick('CTX:global');
    return { mcap: d.total_market_cap.usd, vol: d.total_volume.usd, btcDom: d.market_cap_percentage.btc / 100, ethDom: d.market_cap_percentage.eth / 100, mcapChg24h: d.market_cap_change_percentage_24h_usd / 100, coins: d.active_cryptocurrencies, at: d.updated_at * 1000 };
  },
  true,
);

// ───────── stablecoins ─────────
export interface Stables {
  total: number;
  prevDay: number;
  prevWeek: number;
  prevMonth: number;
  top: { symbol: string; name: string; now: number; prevWeek: number; prevMonth: number }[];
  history: { t: number; v: number }[];
}
export const stablecoins = cached(
  'stables',
  3_600_000,
  async (): Promise<Stables> => {
    reg('CTX:stables', 'DefiLlama stablecoins API', 'Stablecoin supply (USD-pegged)', 'historical', 'hourly (supply), daily (history)', ['USD-pegged stablecoins only', 'supply on all chains as tracked by DefiLlama']);
    const [list, hist] = await Promise.all([getJSON<any>('https://stablecoins.llama.fi/stablecoins?includePrices=false'), getJSON<any[]>('https://stablecoins.llama.fi/stablecoincharts/all')]);
    const usd = (x: any) => +(x?.peggedUSD ?? 0);
    const assets = (list.peggedAssets ?? []).filter((a: any) => a.pegType === 'peggedUSD');
    const sum = (f: (a: any) => number) => assets.reduce((s: number, a: any) => s + f(a), 0);
    const top = assets
      .map((a: any) => ({ symbol: String(a.symbol), name: String(a.name), now: usd(a.circulating), prevWeek: usd(a.circulatingPrevWeek), prevMonth: usd(a.circulatingPrevMonth) }))
      .sort((a: any, b: any) => b.now - a.now)
      .slice(0, 8);
    provenance.tick('CTX:stables');
    return {
      total: sum((a) => usd(a.circulating)),
      prevDay: sum((a) => usd(a.circulatingPrevDay)),
      prevWeek: sum((a) => usd(a.circulatingPrevWeek)),
      prevMonth: sum((a) => usd(a.circulatingPrevMonth)),
      top,
      history: hist.slice(-400).map((x) => ({ t: +x.date * 1000, v: usd(x.totalCirculatingUSD) })),
    };
  },
  true,
);

// ───────── bitcoin network ─────────
export interface BtcNetwork {
  fees: { fastest: number; halfHour: number; hour: number; economy: number };
  mempool: { count: number; vsize: number; totalFeeBtc: number };
  hashrate: { t: number; v: number }[];
  currentHashrate: number;
  difficulty: number;
  adj: { progress: number; change: number; retarget: number; remainingBlocks: number };
}
export const btcNetwork = cached('btcnet', 60_000, async (): Promise<BtcNetwork> => {
  reg('CTX:btcnet', 'mempool.space REST API', 'Bitcoin fees, mempool, hashrate, difficulty', 'delayed', 'every minute', ['fee estimates are mempool.space\'s', 'hashrate is estimated from block times (3-month daily averages)']);
  const [f, m, h, d] = await Promise.all([getJSON<any>('https://mempool.space/api/v1/fees/recommended'), getJSON<any>('https://mempool.space/api/mempool'), getJSON<any>('https://mempool.space/api/v1/mining/hashrate/3m'), getJSON<any>('https://mempool.space/api/v1/difficulty-adjustment')]);
  provenance.tick('CTX:btcnet');
  return {
    fees: { fastest: f.fastestFee, halfHour: f.halfHourFee, hour: f.hourFee, economy: f.economyFee },
    mempool: { count: m.count, vsize: m.vsize, totalFeeBtc: m.total_fee / 1e8 },
    hashrate: (h.hashrates ?? []).map((x: any) => ({ t: x.timestamp * 1000, v: x.avgHashrate })),
    currentHashrate: h.currentHashrate,
    difficulty: h.currentDifficulty,
    adj: { progress: d.progressPercent / 100, change: d.difficultyChange / 100, retarget: d.estimatedRetargetDate, remainingBlocks: d.remainingBlocks },
  };
});

// ───────── macro ─────────
export const MACRO = [
  { sym: '^GSPC', name: 'S&P 500' },
  { sym: '^NDX', name: 'Nasdaq 100' },
  { sym: 'DX-Y.NYB', name: 'Dollar index' },
  { sym: 'GC=F', name: 'Gold' },
  { sym: '^TNX', name: 'US 10-year yield' },
  { sym: '^VIX', name: 'VIX' },
  { sym: 'IBIT', name: 'iShares Bitcoin ETF' },
] as const;

export interface MacroRow {
  sym: string;
  name: string;
  last: number;
  chg1d: number;
  chg30d: number;
  /** correlation of daily returns with BTC over the last 30 and 90 shared days */
  corr30: number;
  corr90: number;
  closes: { t: number; v: number }[];
  /** yields move in points, not percent: the 10-year's change is in percentage points */
  isYield: boolean;
}

/** daily close per UTC date key (yyyy-mm-dd) from a Yahoo chart response */
export function yahooDaily(j: any): { day: string; t: number; v: number }[] {
  const r = j?.chart?.result?.[0];
  if (!r) return [];
  const off = (r.meta?.gmtoffset ?? 0) * 1000;
  const ts: number[] = r.timestamp ?? [];
  const cl: (number | null)[] = r.indicators?.quote?.[0]?.close ?? [];
  const out: { day: string; t: number; v: number }[] = [];
  ts.forEach((t, i) => {
    const v = cl[i];
    if (v == null || !Number.isFinite(v)) return;
    out.push({ day: new Date(t * 1000 + off).toISOString().slice(0, 10), t: t * 1000, v });
  });
  return out;
}

/** correlation of daily returns of two series joined on date, over the last `n` shared days */
export function dailyCorr(a: { day: string; v: number }[], b: Map<string, number>, n: number): number {
  const pairs: [number, number][] = [];
  for (const x of a) {
    const y = b.get(x.day);
    if (y !== undefined) pairs.push([x.v, y]);
  }
  const ra: number[] = [],
    rb: number[] = [];
  for (let i = 1; i < pairs.length; i++) {
    ra.push(Math.log(pairs[i][0] / pairs[i - 1][0]));
    rb.push(Math.log(pairs[i][1] / pairs[i - 1][1]));
  }
  return corrAt(ra.slice(-n), rb.slice(-n), 0);
}

export const macro = cached(
  'macro',
  900_000,
  async (): Promise<{ rows: MacroRow[]; errors: string[] }> => {
    reg('CTX:macro', 'Yahoo Finance chart endpoint (unofficial, via the local data relay) + Binance BTCUSDT daily klines', 'Macro markets and their correlation with BTC', 'delayed', 'every 15 min', ['unofficial endpoint: it may change or stop without notice', 'daily closes; stock-market days only, so BTC is taken on the same dates', 'quotes may be delayed by the exchanges (15-20 min)']);
    const btc = await klines('BINANCE:BTCUSDT', '1d', 200);
    const btcDay = new Map(btc.map((k) => [new Date(k.t).toISOString().slice(0, 10), k.c]));
    const res = await Promise.allSettled(MACRO.map((m) => getJSON<any>(`/proxy/data/yahoo/${encodeURIComponent(m.sym)}?range=6mo&interval=1d`, { retries: 1 })));
    const rows: MacroRow[] = [],
      errors: string[] = [];
    res.forEach((r, i) => {
      const m = MACRO[i];
      if (r.status !== 'fulfilled') return void errors.push(`${m.name}: ${r.reason?.message ?? r.reason}`);
      const d = yahooDaily(r.value);
      if (d.length < 2) return void errors.push(`${m.name}: no data`);
      const meta = r.value.chart.result[0].meta;
      const last = +meta.regularMarketPrice || d[d.length - 1].v;
      const prev = d[d.length - 1].day === new Date(meta.regularMarketTime * 1000 + (meta.gmtoffset ?? 0) * 1000).toISOString().slice(0, 10) ? d[d.length - 2].v : d[d.length - 1].v;
      const ago = d[Math.max(0, d.length - 22)].v;
      const isYield = m.sym === '^TNX';
      rows.push({ sym: m.sym, name: m.name, last, chg1d: isYield ? last - prev : last / prev - 1, chg30d: isYield ? last - ago : last / ago - 1, corr30: dailyCorr(d, btcDay, 30), corr90: dailyCorr(d, btcDay, 90), closes: d.map((x) => ({ t: x.t, v: x.v })), isYield });
    });
    provenance.tick('CTX:macro');
    return { rows, errors };
  },
  true,
);

// ───────── US Treasury curve ─────────
export const TENORS = ['1 Mo', '2 Mo', '3 Mo', '4 Mo', '6 Mo', '1 Yr', '2 Yr', '3 Yr', '5 Yr', '7 Yr', '10 Yr', '20 Yr', '30 Yr'];
export const TENOR_YEARS: Record<string, number> = { '1 Mo': 1 / 12, '1.5 Month': 1.5 / 12, '2 Mo': 2 / 12, '3 Mo': 0.25, '4 Mo': 4 / 12, '6 Mo': 0.5, '1 Yr': 1, '2 Yr': 2, '3 Yr': 3, '5 Yr': 5, '7 Yr': 7, '10 Yr': 10, '20 Yr': 20, '30 Yr': 30 };

export interface CurveRow {
  date: string;
  y: Record<string, number>;
}
/** parse the treasury.gov daily par yield curve CSV (newest first in the file) → rows oldest first */
export function parseTreasuryCsv(csv: string): CurveRow[] {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const head = lines[0].split(',').map((h) => h.replace(/"/g, '').trim());
  const out: CurveRow[] = [];
  for (const l of lines.slice(1)) {
    const c = l.split(',');
    const [mm, dd, yyyy] = c[0].split('/');
    if (!yyyy) continue;
    const y: Record<string, number> = {};
    head.forEach((h, i) => {
      if (i === 0) return;
      const v = parseFloat(c[i]);
      if (Number.isFinite(v)) y[h] = v;
    });
    out.push({ date: `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`, y });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

export const treasuryCurve = cached(
  'ust',
  3_600_000,
  async (): Promise<CurveRow[]> => {
    reg('CTX:ust', 'U.S. Treasury daily par yield curve CSV (home.treasury.gov, via the local data relay)', 'US Treasury par yield curve', 'historical', 'one curve per business day', ['par yields, published after the close of each business day']);
    const yr = new Date().getUTCFullYear();
    const get = (y: number) => getText(`/proxy/data/treasury/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`, { retries: 1 });
    let rows = parseTreasuryCsv(await get(yr));
    // early in a year the current file is short: add last year's for the month-ago and year-ago comparisons
    if (rows.length < 260) rows = [...parseTreasuryCsv(await get(yr - 1).catch(() => '')), ...rows];
    provenance.tick('CTX:ust');
    return rows;
  },
  true,
);

/** the row closest to (at or before) `daysAgo` calendar days before the last one */
export function rowDaysBefore(rows: CurveRow[], daysAgo: number): CurveRow | undefined {
  if (!rows.length) return undefined;
  const target = Date.parse(rows[rows.length - 1].date) - daysAgo * DAY;
  for (let i = rows.length - 1; i >= 0; i--) if (Date.parse(rows[i].date) <= target) return rows[i];
  return rows[0];
}
