import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * News proxy. Public crypto RSS feeds do not send CORS headers, so the renderer
 * cannot fetch them directly. This middleware fetches ONLY allow-listed feed URLs
 * server-side (dev/preview server; the Electron shell will do the same in main).
 */
export const NEWS_FEEDS: Record<string, string> = {
  coindesk: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
  cointelegraph: 'https://cointelegraph.com/rss',
  decrypt: 'https://decrypt.co/feed',
  theblock: 'https://www.theblock.co/rss.xml',
  bitcoinmagazine: 'https://bitcoinmagazine.com/.rss/full/',
};

function newsProxy(): Plugin {
  const handler = async (req: any, res: any, next: any) => {
    if (!req.url?.startsWith('/proxy/news/')) return next();
    const id = req.url.slice('/proxy/news/'.length).split('?')[0];
    const target = NEWS_FEEDS[id];
    if (!target) { res.statusCode = 404; res.end('unknown feed'); return; }
    try {
      const r = await fetch(target, { headers: { 'User-Agent': 'Veltrix/0.1 (+rss reader)' }, redirect: 'follow' });
      const body = await r.text();
      res.statusCode = r.status;
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'max-age=60');
      res.end(body);
    } catch (e: any) {
      res.statusCode = 502; res.end(String(e?.message ?? e));
    }
  };
  return {
    name: 'veltrix-news-proxy',
    configureServer(s) { s.middlewares.use(handler); },
    configurePreviewServer(s) { s.middlewares.use(handler); },
  };
}

export default defineConfig({
  plugins: [react(), newsProxy()],
  server: { port: 5173 },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
} as any);
