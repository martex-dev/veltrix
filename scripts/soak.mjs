/**
 * Soak test — runs the desktop app on live data for a while and records resource use over time.
 *
 *   node scripts/soak.mjs [minutes=30] [--packaged] [--app <dir>] [--heavy]
 *
 * --app <dir>  run the packaged build from another folder (e.g. a copy, so release/ can be rebuilt meanwhile)
 * --heavy      also open the Multibook workspace (Binance+Bybit+OKX perps aggregated, Coinbase) so several
 *              venues stream at once
 * --minimised  keep the window out of the way (nothing is drawn, so `busy` excludes drawing)
 *
 * Every 30 s (5 min for runs over 2 h) it forces a GC, then samples (over CDP) the renderer's retained JS heap, DOM node count, event listeners and
 * the main thread's busy fraction (Performance.getMetrics TaskDuration delta), plus trade-store
 * and heatmap sizes of every live session and (Windows) the renderer's private memory. Appends each sample to release/soak-<timestamp>.csv (an interrupted run keeps its rows) and prints a
 * summary with the heap growth rate (linear fit over the second half, after warm-up).
 * `hidden` = the window was minimised or covered (nothing drawn), `shield` = 0 means the page was reloaded,
 * `ws` = active workspace; a change in the last two means the run was disturbed.
 * Uses a throw-away profile; needs internet. No dependencies.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const minutes = +(process.argv.find((a) => /^\d+(\.\d+)?$/.test(a)) ?? 30);
const packaged = process.argv.includes('--packaged') || process.argv.includes('--app');
const appArg = process.argv.indexOf('--app');
const appDir = appArg > 0 ? path.resolve(process.argv[appArg + 1]) : path.join(ROOT, 'release', `Veltrix-${process.platform}-${process.arch}`);
const heavy = process.argv.includes('--heavy');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = await new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'veltrix-soak-'));
const cmd = packaged ? path.join(appDir, process.platform === 'win32' ? 'Veltrix.exe' : 'veltrix') : createRequire(import.meta.url)('electron');
const args = [...(packaged ? [] : [path.join(ROOT, 'electron/main.cjs')]), `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`];
const env = { ...process.env, VELTRIX_PORT: '0', VELTRIX_NO_UPDATE: '1' };
delete env.VELTRIX_URL;
const proc = spawn(cmd, args, { env, stdio: 'ignore' });

let page;
for (let k = 0; k < 60 && !page; k++) {
  try {
    page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  } catch {
    /* starting */
  }
  if (!page) await sleep(500);
}
if (!page) throw new Error('app did not start');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pend = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) (pend.get(d.id)(d), pend.delete(d.id));
};
await new Promise((r) => (ws.onopen = r));
// the app going away (closed by hand, crash) ends the run: say so and still print the summary
let closed = false;
proc.on('exit', (code, sig) => ((closed = true), finishing || console.log(`[soak] the app exited (code ${code}, signal ${sig})`)));
let finishing = false;
ws.onclose = () => {
  closed = true;
  for (const r of pend.values()) r({});
  pend.clear();
};
const send = (method, params = {}) => new Promise((r) => (closed ? r({}) : (pend.set(++id, r), ws.send(JSON.stringify({ id, method, params })))));
const evalJ = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Performance.enable');
// the window must not be mistaken for the normal app: run 3 was spoilt by being used
await evalJ(`document.title = 'VELTRIX soak test (${minutes} min) - do not use'; 1`);
if (heavy) {
  // wait for the UI, then create and activate the Multibook workspace via the ＋ menu
  for (let k = 0; k < 40 && !(await evalJ(`document.querySelectorAll('.wstab').length > 1`)); k++) await sleep(500);
  await evalJ(`[...document.querySelectorAll('.wstab')].find((t) => t.textContent.trim() === '＋').click(); 1`);
  await sleep(300);
  await evalJ(`[...document.querySelectorAll('.menu .mi')].find((m) => m.textContent.trim() === 'Multibook')?.click(); 1`);
  console.log('[soak] heavy mode: Multibook workspace opened');
}

// Shield: run 3 was spoilt by someone using the window. Swallow mouse and keyboard input and say why
// (the title bar still works, so the window can be moved, covered, minimised or closed).
await evalJ(`(() => {
  const d = document.createElement('div');
  d.id = 'soak-shield';
  d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:not-allowed';
  const t = d.appendChild(document.createElement('div'));
  t.textContent = 'TEST RUNNING (${minutes} min) - this window ignores clicks and keys. Cover it if you like, but do not close it.';
  t.style.cssText = 'position:absolute;bottom:40px;left:50%;transform:translateX(-50%);background:#b45309;color:#fff;font:600 13px sans-serif;padding:8px 14px;border-radius:6px';
  document.body.appendChild(d);
  const eat = (e) => (e.stopImmediatePropagation(), e.preventDefault());
  for (const n of ['keydown', 'keyup', 'keypress']) window.addEventListener(n, eat, true);
  for (const n of ['pointerdown', 'mousedown', 'click', 'contextmenu', 'dblclick', 'wheel', 'drop', 'dragover']) window.addEventListener(n, eat, { capture: true, passive: false });
  return 1;
})()`);

// the renderer's private memory: typed arrays (trade store, heatmap) and browser objects are outside the JS heap
const rendererMB = () => {
  if (process.platform !== 'win32') return '';
  try {
    return +execFileSync('powershell', ['-NoProfile', '-Command', `[int]((Get-CimInstance Win32_Process -Filter "ParentProcessId=${proc.pid}" | Where-Object { $_.CommandLine -match 'type=renderer' } | Measure-Object PrivatePageCount -Sum).Sum / 1MB)`], { encoding: 'utf8', timeout: 20_000 });
  } catch {
    return '';
  }
};
if (process.argv.includes('--minimised')) {
  const w = (await send('Browser.getWindowForTarget')).result;
  if (w) await send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'minimized' } });
}

const rows = [];
let out = '';
const t0 = Date.now();
let lastTask = NaN,
  lastT = NaN;
const end = t0 + minutes * 60_000;
console.log(`[soak] ${minutes} min, ${packaged ? 'packaged build ' + appDir : 'electron + dist'}${heavy ? ', heavy' : ''}, sampling every ${minutes > 120 ? 300 : 30} s`);
while (Date.now() < end && !closed) {
  for (const due = Date.now() + Math.min(minutes > 120 ? 300_000 : 30_000, Math.max(0, end - Date.now())); Date.now() < due && !closed; ) await sleep(Math.min(1000, Math.max(1, due - Date.now())));
  if (closed) break;
  // collect garbage first so the heap figure is what is retained, not what is waiting for GC
  await send('HeapProfiler.collectGarbage');
  const m = Object.fromEntries(((await send('Performance.getMetrics')).result?.metrics ?? []).map((x) => [x.name, x.value]));
  const now = Date.now();
  const busy = isFinite(lastTask) ? (m.TaskDuration - lastTask) / ((now - lastT) / 1000) : NaN;
  lastTask = m.TaskDuration;
  lastT = now;
  const app = await evalJ(`(() => { const ss = window.__veltrixShared?.sessions?.all() ?? []; return { sessions: ss.length, trades: ss.reduce((a, s) => a + s.store.length, 0), heat: ss.reduce((a, s) => a + s.heat.length, 0), heatMB: +(ss.reduce((a, s) => a + s.heat.bytes, 0) / 1048576).toFixed(1), hidden: +document.hidden, shield: +!!document.getElementById('soak-shield'), ws: (document.querySelector('.wstab.active')?.textContent ?? '').replace(/[^a-zA-Z0-9 ]/g, '').trim() }; })()`);
  const procMB = rendererMB();
  if (closed || !app) break;
  const row = { min: +((now - t0) / 60000).toFixed(1), heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), nodes: m.Nodes, listeners: m.JSEventListeners, busy: +busy.toFixed(3), ...app, procMB };
  rows.push(row);
  // append as we go, so an interrupted run still leaves its samples
  if (!out) {
    out = path.join(ROOT, 'release', `soak-${new Date(t0).toISOString().replace(/[:.]/g, '-')}.csv`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Object.keys(row).join(',') + '\n');
  }
  fs.appendFileSync(out, Object.values(row).join(',') + '\n');
  console.log(`[soak] ${JSON.stringify(row)}`);
}
if (closed) console.log(`[soak] ENDED EARLY at ${((Date.now() - t0) / 60000).toFixed(1)} of ${minutes} min: the app was closed or crashed`);
const early = closed;
finishing = true;
ws.close();
proc.kill();
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch {
  /* locked for a moment */
}

if (!rows.length) process.exit(2);
// heap growth: least-squares slope over the second half (after warm-up/backfill)
const half = rows.slice(Math.floor(rows.length / 2));
const n = half.length;
const mx = half.reduce((a, r) => a + r.min, 0) / n,
  my = half.reduce((a, r) => a + r.heapMB, 0) / n;
const slope = half.reduce((a, r) => a + (r.min - mx) * (r.heapMB - my), 0) / Math.max(1e-9, half.reduce((a, r) => a + (r.min - mx) ** 2, 0));
const busyVals = rows.map((r) => r.busy).filter(isFinite);
console.log(
  `[soak] done: heap ${rows[0].heapMB} → ${rows[rows.length - 1].heapMB} MB, second-half slope ${slope.toFixed(2)} MB/min, DOM nodes ${rows[0].nodes} → ${rows[rows.length - 1].nodes}, listeners ${rows[0].listeners} → ${rows[rows.length - 1].listeners}, main-thread busy avg ${(busyVals.reduce((a, b) => a + b, 0) / Math.max(1, busyVals.length)).toFixed(2)} s/s, max ${Math.max(...busyVals).toFixed(2)} · ${path.relative(ROOT, out)}`,
);
process.exit(early ? 2 : 0);
