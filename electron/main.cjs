/**
 * VELTRIX desktop shell (Electron main process).
 *
 * - Serves the production build (dist/) from a local HTTP server bound to 127.0.0.1, together with
 *   the allow-listed RSS proxy (/proxy/news/<id>) and market-data relay (/proxy/data/<id>/…, see
 *   dataProxy.cjs) — the same contract as the Vite dev server.
 *   The port is always the same: layouts, the simulated account and recordings belong to the
 *   page's origin, and the port is part of it.
 * - Pop-out panels (window.open to the same origin) open as native windows,
 *   so multi-monitor layouts work like any desktop trading platform.
 * - Any other URL (news articles, docs) opens in the system browser; the app
 *   windows can never navigate away from the local origin.
 * - Starting the app twice brings the running one to the front.
 *
 *   npm run desktop                       → build + launch
 *   VELTRIX_URL=http://localhost:5173 npx electron electron/main.cjs   → against the dev server
 *   VELTRIX_PORT=0                        → any free port (tests with a throw-away profile)
 */
const { app, BrowserWindow, dialog, shell, Menu } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const updater = require('./updater.cjs');
const windowState = require('./windowState.cjs');
const dataProxy = require('./dataProxy.cjs');

const FEEDS = require('../config/news-feeds.json');
const DIST = path.join(__dirname, '..', 'dist');
const ICON = path.join(__dirname, 'icon.png');
const PORT = 47815;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.ico': 'image/x-icon' };

async function serve(req, res) {
  // a web page that points its own name at 127.0.0.1 gets nothing
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return void res.writeHead(403).end();
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname.startsWith('/proxy/data/')) {
    const target = req.method === 'GET' ? dataProxy.proxyTarget(url.pathname, url.search) : null;
    if (!target) return void res.writeHead(404).end('not an allowed data source');
    return dataProxy.relay(target, res);
  }
  if (url.pathname.startsWith('/proxy/news/')) {
    const id = url.pathname.slice('/proxy/news/'.length);
    if (!Object.hasOwn(FEEDS, id)) return void res.writeHead(404).end('unknown feed');
    try {
      const r = await fetch(FEEDS[id], { headers: { 'User-Agent': 'Veltrix (rss reader)' }, redirect: 'follow' });
      const body = await r.text();
      res.writeHead(r.status, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'max-age=60' });
      return void res.end(body);
    } catch (e) {
      return void res.writeHead(502).end(String(e && e.message));
    }
  }
  // static files; resolve inside dist only (no path traversal)
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return void res.writeHead(403).end();
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  // the page itself must be fresh after an update; the files it names carry a hash
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'max-age=31536000, immutable' });
  fs.createReadStream(file).pipe(res);
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      serve(req, res).catch(() => (res.headersSent ? res.destroy() : res.writeHead(400).end()));
    });
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv.address().port));
  });
}

async function startServer() {
  if (process.env.VELTRIX_PORT) return listen(Number(process.env.VELTRIX_PORT) || 0);
  try {
    return await listen(PORT);
  } catch (e) {
    // the saved layouts belong to the usual port: say why they are not there
    dialog.showMessageBox({ type: 'warning', title: 'Veltrix', message: 'Your saved layouts are not available right now', detail: `Another program is using port ${PORT} on this computer (${e.code}). Veltrix opens with its standard layouts; close the other program and start Veltrix again to get yours back.` });
    return listen(0);
  }
}

let mainWindow = null;

function createWindow(url) {
  const { maximized, ...bounds } = windowState.load();
  const win = new BrowserWindow({
    width: 1600,
    height: 950,
    ...bounds,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#121417',
    title: 'VELTRIX',
    icon: ICON, // window / taskbar icon (scripts/make-icon.mjs)
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  if (maximized) win.maximize();
  windowState.track(win);
  const { origin } = new URL(url);
  const ours = (u) => {
    try {
      return new URL(u).origin === origin;
    } catch {
      return false;
    }
  };
  // pop-outs too: whatever a window opens or goes to, only our own pages stay inside the app
  const guard = (wc) => {
    wc.setWindowOpenHandler(({ url: u }) => {
      if (ours(u)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 760, backgroundColor: '#121417', autoHideMenuBar: true, icon: ICON } };
      if (/^https?:\/\//.test(u)) shell.openExternal(u);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, u) => {
      if (ours(u)) return;
      e.preventDefault();
      if (/^https?:\/\//.test(u)) shell.openExternal(u);
    });
    wc.on('did-create-window', (w) => guard(w.webContents));
  };
  guard(win.webContents);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.loadURL(url);
  mainWindow = win;
  return win;
}

// A covered or minimised window must keep its feeds, alerts and paper orders on time: Chromium would
// slow page timers to 1/s and, after 5 minutes, to 1/min. Drawing still stops while hidden.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-features', 'IntensiveWakeUpThrottling');
app.setAppUserModelId('dev.martex.veltrix');

if (!app.requestSingleInstanceLock()) app.quit();
else {
  let url = '';
  app.on('second-instance', () => {
    const w = mainWindow ?? (url ? createWindow(url) : null);
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.focus();
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    if (!process.env.VELTRIX_URL && !fs.existsSync(path.join(DIST, 'index.html'))) {
      console.error('dist/ not found — run `npm run build` first (or use `npm run desktop`).');
      app.quit();
      return;
    }
    url = process.env.VELTRIX_URL || `http://127.0.0.1:${await startServer()}/`;
    console.log(`[veltrix] serving ${url}`);
    updater.start(new URL(url).origin);
    createWindow(url);
    app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow(url));
  });
  app.on('window-all-closed', () => app.quit());
}
