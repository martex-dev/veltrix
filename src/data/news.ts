/**
 * News & market intelligence from public RSS feeds (headlines + summaries +
 * links only). RSS feeds do not allow CORS, so requests go through the
 * Veltrix allow-listed proxy at /proxy/news/<feed> (see vite.config.ts).
 */
import { provenance } from './provenance';

export interface NewsItem {
  id: string;
  source: string;
  title: string;
  link: string;
  ts: number;
  summary: string;
  tags: string[];
}

export const FEEDS: { id: string; name: string }[] = [
  { id: 'coindesk', name: 'CoinDesk' },
  { id: 'cointelegraph', name: 'Cointelegraph' },
  { id: 'decrypt', name: 'Decrypt' },
  { id: 'theblock', name: 'The Block' },
  { id: 'bitcoinmagazine', name: 'Bitcoin Magazine' },
];

const TAGS: [string, RegExp][] = [
  ['BTC', /\bbitcoin\b|\bbtc\b/i],
  ['ETH', /\bethereum\b|\beth\b|ether\b/i],
  ['SOL', /\bsolana\b|\bsol\b/i],
  ['ETF', /\betf\b/i],
  ['REG', /\bsec\b|regulat|lawsuit|court|cftc|mica\b/i],
  ['MACRO', /\bfed\b|inflation|cpi\b|rates?\b|treasury|fomc|recession/i],
  ['HACK', /hack|exploit|breach|drain/i],
  ['DERIV', /option|futures|liquidat|funding|open interest/i],
  ['STABLE', /stablecoin|usdt|usdc|tether/i],
];

function strip(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, '’').replace(/&#8220;|&#8221;|&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}

export function parseRss(xml: string, source: string): NewsItem[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const items = [...doc.querySelectorAll('item, entry')];
  return items.map((it) => {
    const g = (sel: string) => it.querySelector(sel)?.textContent ?? '';
    const title = strip(g('title'));
    const link = it.querySelector('link')?.getAttribute('href') || g('link').trim();
    const date = g('pubDate') || g('published') || g('updated') || g('dc\\:date');
    const summary = strip(g('description') || g('summary') || g('content')).slice(0, 400);
    const text = title + ' ' + summary;
    return { id: source + ':' + (g('guid') || link || title), source, title, link, ts: Date.parse(date) || Date.now(), summary, tags: TAGS.filter(([, r]) => r.test(text)).map(([t]) => t) };
  });
}

export async function fetchNews(feeds = FEEDS.map((f) => f.id)): Promise<{ items: NewsItem[]; errors: string[] }> {
  provenance.register({ key: 'NEWS:rss', source: 'Public RSS via local proxy', exchange: 'news', instrument: '—', dataType: 'Headlines + summaries', kind: 'delayed', tsPrecision: 's', updateFrequency: 'polled (2 min)', coverage: 'latest ~20–50 items per feed', limitations: ['headlines only; full articles on publisher sites', 'requires the Veltrix dev/desktop proxy (no CORS on RSS)', 'tags are keyword heuristics'] });
  const errors: string[] = [];
  const res = await Promise.allSettled(
    feeds.map(async (f) => {
      const r = await fetch(`/proxy/news/${f}`);
      if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
      return parseRss(await r.text(), FEEDS.find((x) => x.id === f)?.name ?? f);
    }),
  );
  const items: NewsItem[] = [];
  res.forEach((r) => (r.status === 'fulfilled' ? items.push(...r.value) : errors.push(String(r.reason?.message ?? r.reason))));
  provenance.tick('NEWS:rss');
  if (!items.length) provenance.status('NEWS:rss', 'down');
  const seen = new Set<string>();
  return { items: items.filter((i) => (seen.has(i.title) ? false : (seen.add(i.title), true))).sort((a, b) => b.ts - a.ts), errors };
}
