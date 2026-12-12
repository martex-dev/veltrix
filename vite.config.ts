import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * News proxy. Public crypto RSS feeds do not send CORS headers, so the renderer
 * cannot fetch them directly. This middleware fetches ONLY allow-listed feed URLs
 * server-side (dev/preview server; the Electron shell will do the same in main).
 */
import FEEDS from './config/news-feeds.json';
import { createRequire } from 'node:module';
const { proxyTarget, relay } = createRequire(import.meta.url)('./electron/dataProxy.cjs');
export const NEWS_FEEDS: Record<string, string> = FEEDS;

function newsProxy(): Plugin {
  const handler = async (req: any, res: any, next: any) => {
    if (req.url?.startsWith('/proxy/data/')) {
      const u = new URL(req.url, 'http://localhost');
      const target = req.method === 'GET' ? proxyTarget(u.pathname, u.search) : null;
      if (!target) { res.statusCode = 404; res.end('not an allowed data source'); return; }
      return relay(target, res);
    }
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
  // release/ holds the packaged desktop build (locked .exe on Windows) — never watch it
  server: { port: 5173, watch: { ignored: ['**/release/**', '**/release-soak*/**'] } },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
} as any);
