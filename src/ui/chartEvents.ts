/** Events to mark on a chart: this week's economic releases and headlines about the market. */
import { useEffect, useRef } from 'react';
import { fetchNews, type NewsItem } from '../data/news';
import { ecoCalendar, type EcoEvent } from '../data/markets';

export interface ChartEvent {
  id: string;
  t: number;
  kind: 'eco' | 'news';
  title: string;
  /** who says so */
  from: string;
  note?: string;
  link?: string;
  strong: boolean;
}

/** headlines that concern `base` or the market as a whole, and US releases of medium or high impact; only up to `now` */
export function chartEvents(eco: EcoEvent[], news: NewsItem[], base: string, now: number): ChartEvent[] {
  const out: ChartEvent[] = [];
  for (const e of eco) {
    if (e.ts > now || e.country !== 'USD' || (e.impact !== 'High' && e.impact !== 'Medium')) continue;
    out.push({ id: `eco${e.ts}${e.title}`, t: e.ts, kind: 'eco', title: e.title, from: `US release, ${e.impact.toLowerCase()} impact`, note: e.forecast ? `(forecast ${e.forecast}, before ${e.previous})` : undefined, strong: e.impact === 'High' });
  }
  for (const n of news) {
    const own = n.tags.includes(base),
      wide = n.tags.some((x) => x === 'MACRO' || x === 'ETF' || x === 'REG' || x === 'HACK');
    if (n.ts > now || (!own && !wide)) continue;
    out.push({ id: n.id, t: n.ts, kind: 'news', title: n.title, from: n.source, link: /^https?:/.test(n.link) ? n.link : undefined, strong: own });
  }
  return out.sort((a, b) => a.t - b.t);
}

const baseOf = (id: string) => (id.split(':').pop() ?? '').replace(/(USDT|USDC|FDUSD|BUSD|USD|PERP|-).*$/, '');

/** a ref with the events, refreshed every five minutes while `on`; whatever could not be loaded is left out */
export function useChartEvents(on: boolean, symbol: string, onData: () => void) {
  const ref = useRef<ChartEvent[]>([]);
  const cb = useRef(onData);
  cb.current = onData;
  useEffect(() => {
    ref.current = [];
    if (!on || symbol.startsWith('REPLAY:')) return;
    let alive = true;
    const load = async () => {
      const [e, n] = await Promise.allSettled([ecoCalendar(), fetchNews()]);
      if (!alive) return;
      ref.current = chartEvents(e.status === 'fulfilled' ? e.value.events : [], n.status === 'fulfilled' ? n.value.items : [], baseOf(symbol), Date.now());
      cb.current();
    };
    void load();
    const tm = setInterval(() => void load(), 300_000);
    return () => {
      alive = false;
      clearInterval(tm);
    };
  }, [on, symbol]);
  return ref;
}
