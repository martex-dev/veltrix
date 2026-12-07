/**
 * VELTRIX desktop shell (Electron main process).
 *
 * - Serves the production build (dist/) from a local HTTP server bound to
 *   127.0.0.1 on a random port, together with the allow-listed RSS proxy
 *   (/proxy/news/<id>) — the same contract as the Vite dev server.
 * - Pop-out panels (window.open to the same origin) open as native windows,
 *   so multi-monitor layouts work like any desktop trading platform.
 * - Any other URL (news articles, docs) opens in the system browser; the app
 *   windows can never navigate away from the local origin.
 *
 *   npm run desktop                       → build + launch
 *   VELTRIX_URL=http://localhost:5173 npx electron electron/main.cjs   → against the dev server
 */
const { app, BrowserWindow, shell, Menu } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const FEEDS = require('../config/news-feeds.json');
const DIST = path.join(__dirname, '..', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.ico': 'image/x-icon' };

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/proxy/news/')) {
        const target = FEEDS[url.pathname.slice('/proxy/news/'.length)];
        if (!target) return void res.writeHead(404).end('unknown feed');
        try {
          const r = await fetch(target, { headers: { 'User-Agent': 'Veltrix/0.3 (+rss reader)' }, redirect: 'follow' });
          res.writeHead(r.status, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'max-age=60' });
          return void res.end(await r.text());
        } catch (e) {
          return void res.writeHead(502).end(String(e && e.message));
        }
      }
      // static files; resolve inside dist only (no path traversal)
      let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
      if (!file.startsWith(DIST)) return void res.writeHead(403).end();
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
  });
}

function createWindow(url, opts = {}) {
  const win = new BrowserWindow({
    width: 1600,
    height: 950,
    backgroundColor: '#07090d',
    title: 'VELTRIX',
    icon: path.join(__dirname, 'icon.png'), // window / taskbar icon (scripts/make-icon.mjs); the .exe file icon itself is unchanged (needs rcedit)
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    ...opts,
  });
  const origin = new URL(url).origin;
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (u.startsWith(origin)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 760, backgroundColor: '#07090d', autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png') } };
    if (/^https?:\/\//.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, u) => {
    if (!u.startsWith(origin)) {
      e.preventDefault();
      if (/^https?:\/\//.test(u)) shell.openExternal(u);
    }
  });
  win.loadURL(url);
  return win;
}

// A covered or minimised window must keep its feeds, alerts and paper orders on time: Chromium would
// slow page timers to 1/s and, after 5 minutes, to 1/min. Drawing still stops while hidden.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-features', 'IntensiveWakeUpThrottling');

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const url = process.env.VELTRIX_URL || `http://127.0.0.1:${await startServer()}/`;
  if (!process.env.VELTRIX_URL && !fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('dist/ not found — run `npm run build` first (or use `npm run desktop`).');
    app.quit();
    return;
  }
  console.log(`[veltrix] serving ${url}`);
  createWindow(url);
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow(url));
});

app.on('window-all-closed', () => app.quit());
