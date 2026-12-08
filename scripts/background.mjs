/**
 * Does Veltrix keep working while its window is minimised or covered?
 *
 *   node scripts/background.mjs [--packaged] [--mins 7]
 *
 * Starts the desktop app on live data, minimises the window and counts, per minute:
 *   - ticks of a plain 250 ms setInterval (what Chromium does to an ordinary timer)
 *   - heatmap columns, order-book updates and trades of the composite (multi-exchange) book, whose
 *     updates are driven by a timer
 * Opens the Multibook workspace. --main <file> runs another Electron main script. Exits 1 if composite
 * book updates fall below 5 per second (10 expected) in any hidden minute, 2 if the app was closed.
 * Needs internet.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const packaged = process.argv.includes('--packaged');
const mins = +arg('--mins', 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = await new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'veltrix-bg-'));
const cmd = packaged ? path.join(ROOT, 'release', `Veltrix-${process.platform}-${process.arch}`, process.platform === 'win32' ? 'Veltrix.exe' : 'veltrix') : createRequire(import.meta.url)('electron');
const args = [...(packaged ? [] : [path.join(ROOT, arg('--main', 'electron/main.cjs'))]), `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`];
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
ws.onclose = () => {
  if (!done) {
    console.error('[background] the app was closed');
    process.exit(2);
  }
};
let done = false;
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pend.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evalJ = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
for (let k = 0; k < 40 && !(await evalJ(`document.querySelectorAll('.wstab').length > 1`)); k++) await sleep(500);
await evalJ(`[...document.querySelectorAll('.wstab')].find((t) => t.textContent.trim() === '＋').click(); 1`);
await sleep(300);
await evalJ(`[...document.querySelectorAll('.menu .mi')].find((m) => m.textContent.trim() === 'Multibook')?.click(); 1`);
await sleep(25_000);
await evalJ(`window.__bg = { t: 0 }; setInterval(() => window.__bg.t++, 250); 1`);
const snap = () => evalJ(`(() => { const s = window.__veltrixShared.sessions.all().find((x) => x.id.startsWith('AGG')); return { vis: document.visibilityState, t: window.__bg.t, heat: s.heat.version, book: s.stats.diffs, trades: s.stats.trades }; })()`);
const measure = async (label, secs) => {
  const a = await snap();
  const t0 = Date.now();
  await sleep(secs * 1000);
  const b = await snap();
  const dt = (Date.now() - t0) / 1000;
  const r = (k) => (b[k] - a[k]) / dt;
  console.log(`[background] ${label} (${b.vis}): timer ${r('t').toFixed(2)}/s · heatmap ${r('heat').toFixed(2)}/s · book ${r('book').toFixed(1)}/s · trades ${r('trades').toFixed(1)}/s`);
  return r('book');
};
await measure('start', 20);
const w = (await send('Browser.getWindowForTarget')).result;
if (w) await send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'minimized' } });
else spawn('powershell', ['-NoProfile', '-Command', `Add-Type -Name W -Namespace U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int n);'; [U.W]::ShowWindow((Get-Process -Id ${proc.pid}).MainWindowHandle, 6)`], { stdio: 'ignore' });
await sleep(3000);
let low = Infinity;
for (let k = 1; k <= mins; k++) low = Math.min(low, await measure(`hidden minute ${k}`, 60));
done = true;
ws.close();
proc.kill();
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch {
  /* locked for a moment */
}
console.log(`[background] lowest composite-book rate while hidden: ${low.toFixed(2)}/s (10 expected)`);
process.exit(low >= 5 ? 0 : 1);
