/**
 * Does the app remember? Starts a build twice with the same throw-away profile and its normal port,
 * as a user would, and checks that what the first run saved is there in the second; also that a
 * second copy started meanwhile hands over to the first.
 *
 *   node scripts/persist.mjs [exe]      (default: release/installer/win-unpacked/Veltrix.exe)
 *
 * Close Veltrix first: the test needs the usual port.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.argv[2] ?? path.join(ROOT, 'release/installer/win-unpacked/Veltrix.exe');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'veltrix-persist-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => res(port));
  });
});

async function run(fn) {
  const port = await freePort();
  const started = Date.now();
  const proc = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`], { env: { ...process.env, VELTRIX_NO_UPDATE: '1' }, stdio: 'ignore' });
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    await sleep(500);
    page = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page' && t.url.startsWith('http'))).catch(() => null);
  }
  if (!page) throw new Error('the app did not start');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const send = (method, params) => new Promise((res) => {
    const me = ++id;
    const f = (m) => {
      const d = JSON.parse(m.data);
      if (d.id === me) (ws.removeEventListener('message', f), res(d.result));
    };
    ws.addEventListener('message', f);
    ws.send(JSON.stringify({ id: me, method, params }));
  });
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
  const t0 = Date.now();
  while (!(await ev(`document.querySelectorAll('.wstab').length > 1`))) {
    if (Date.now() - t0 > 60_000) throw new Error('the page did not open');
    await sleep(250);
  }
  console.log(`open after ${((Date.now() - started) / 1000).toFixed(1)} s`);
  await sleep(1500);
  const out = await fn(ev, page.url);
  // close the window as a user does, so that it can save its place
  const gone = new Promise((r) => proc.once('exit', () => r('closed')));
  spawn('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${proc.pid}).CloseMainWindow()`], { stdio: 'ignore' });
  const how = await Promise.race([gone, sleep(8000).then(() => (proc.kill(), 'killed'))]);
  console.log('run ended:', how, fs.readdirSync(profile).filter((f) => f.endsWith('.json')));
  ws.close();
  return out;
}

const tabs = `[...document.querySelectorAll('.wstab')].map((t) => t.textContent.replace('✕', '').trim())`;
const first = await run(async (ev, url) => {
  await ev(`[...document.querySelectorAll('.wstab')][1].click(); localStorage.setItem('veltrix.persistTest', 'kept'); 1`);
  await sleep(2500);
  // a second copy with the same profile: ends at once
  const twin = spawn(exe, [`--user-data-dir=${profile}`], { env: { ...process.env, VELTRIX_NO_UPDATE: '1' }, stdio: 'ignore' });
  const ended = await Promise.race([new Promise((r) => twin.once('exit', () => r(true))), sleep(10_000).then(() => (twin.kill(), false))]);
  return { url, tabs: await ev(tabs), active: await ev(`document.querySelector('.wstab.on, .wstab.active')?.textContent`), desktop: await ev(`typeof window.veltrixDesktop`), version: await ev(`document.querySelector('.statusbar .update')?.textContent`), ended };
});
const second = await run(async (ev, url) => ({ url, mark: await ev(`localStorage.getItem('veltrix.persistTest')`), active: await ev(`document.querySelector('.wstab.on, .wstab.active')?.textContent`), db: await ev(`indexedDB.databases().then((l) => l.map((d) => d.name).join())`) }));
console.log(first, second);
const checks = { 'same address': first.url === second.url, 'saved data is there': second.mark === 'kept', 'same workspace in front': first.active === second.active, 'a second copy hands over': first.ended, 'window place saved': fs.existsSync(path.join(profile, 'window.json')) };
for (const [k, ok] of Object.entries(checks)) console.log(`  ${ok ? '✓' : '✗'} ${k}`);
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
