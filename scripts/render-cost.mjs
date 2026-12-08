/**
 * Render cost per workspace and panel, on the real desktop app with live data.
 *
 *   node scripts/render-cost.mjs [--packaged] [--secs 10] [--only Multibook] [--warm 600] [--at 60,600,1800] [--profile]
 *
 * --warm <s>   seconds of live data to collect before measuring (draw cost grows as the view fills)
 * --at <s,s>   measure at these times after opening the workspace (a growth curve; overrides --warm)
 * --profile    also print the 15 functions with the most self time (CPU profile while measuring)
 *
 * Starts the app (Electron + dist/, or the portable build with --packaged) with a throw-away
 * profile, keeps the window in front (focus emulation), opens every preset workspace in turn
 * (creating Multibook), waits for data, then measures for --secs seconds:
 *   - main-thread busy fraction (CDP Performance TaskDuration / ScriptDuration deltas)
 *   - canvas draw time per panel (the app's own useRaf timing, window.__veltrixRender)
 * Prints one table per workspace. Needs internet.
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
const secs = +arg('--secs', 10);
const only = arg('--only', '');
const warm = +arg('--warm', 0);
const at = arg('--at', '').split(',').filter(Boolean).map(Number);
const prof = process.argv.includes('--profile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const port = await new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'veltrix-rc-'));
const cmd = packaged ? path.join(ROOT, 'release', `Veltrix-${process.platform}-${process.arch}`, process.platform === 'win32' ? 'Veltrix.exe' : 'veltrix') : createRequire(import.meta.url)('electron');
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
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pend.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evalJ = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const metrics = async () => Object.fromEntries(((await send('Performance.getMetrics')).result?.metrics ?? []).map((x) => [x.name, x.value]));
await send('Performance.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Page.bringToFront');

for (let k = 0; k < 40 && !(await evalJ(`document.querySelectorAll('.wstab').length > 1`)); k++) await sleep(500);
await evalJ(`[...document.querySelectorAll('.wstab')].find((t) => t.textContent.trim() === '＋').click(); 1`);
await sleep(300);
await evalJ(`[...document.querySelectorAll('.menu .mi')].find((m) => m.textContent.trim() === 'Multibook')?.click(); 1`);
await sleep(500);
const names = (await evalJ(`[...document.querySelectorAll('.wstab')].map((t) => t.textContent.replace('✕', '').trim()).filter((n) => n !== '＋')`)) ?? [];
const size = await evalJ(`innerWidth + '×' + innerHeight`);
console.log(`[render-cost] ${packaged ? 'packaged' : 'electron + dist'} · window ${size} · ${secs} s per workspace`);

const summary = [];
for (const name of names.filter((n) => !only || n === only)) {
  await evalJ(`[...document.querySelectorAll('.wstab')].find((t) => t.textContent.replace('✕', '').trim() === ${JSON.stringify(name)}).click(); 1`);
  const opened = Date.now();
  for (const due of at.length ? at : [warm || (name === 'Multibook' || name === 'Order Flow' ? 25 : 15)]) {
  await sleep(Math.max(0, opened + due * 1000 - Date.now())); // live data + backfill
  const vis = await evalJ('document.visibilityState');
  const r0 = await evalJ('window.__veltrixRender()');
  const m0 = await metrics();
  if (prof) {
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: 500 });
    await send('Profiler.start');
  }
  const t0 = Date.now();
  await sleep(secs * 1000);
  const profile = prof ? (await send('Profiler.stop')).result?.profile : null;
  const r1 = await evalJ('window.__veltrixRender()');
  const m1 = await metrics();
  const dt = (Date.now() - t0) / 1000;
  const busy = (m1.TaskDuration - m0.TaskDuration) / dt;
  const script = (m1.ScriptDuration - m0.ScriptDuration) / dt;
  const rows = Object.entries(r1)
    .map(([p, c]) => {
      const a = r0[p] ?? { draws: 0, ms: 0 };
      return { p, fps: (c.draws - a.draws) / dt, ms: (c.ms - a.ms) / dt };
    })
    .filter((x) => x.fps > 0)
    .sort((a, b) => b.ms - a.ms);
  const draw = rows.reduce((a, r) => a + r.ms, 0);
  summary.push({ name: at.length ? `${name} @${due}s` : name, busy, script, draw });
  console.log(`\n${name} @${Math.round((t0 - opened) / 1000)} s (${vis}): main thread ${(busy * 100).toFixed(1)} % busy (script ${(script * 100).toFixed(1)} %), canvas draws ${draw.toFixed(0)} ms/s`);
  for (const r of rows) console.log(`  ${r.ms.toFixed(1).padStart(7)} ms/s ${r.fps.toFixed(1).padStart(5)} fps  ${r.p}`);
  if (profile) {
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const self = new Map();
    profile.samples.forEach((sid, i) => {
      const cf = byId.get(sid).callFrame;
      const key = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}:${cf.columnNumber + 1}`;
      self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0));
    });
    const tot = [...self.values()].reduce((a, b) => a + b, 0);
    console.log('  self time:');
    [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).forEach(([k, v]) => console.log(`   ${((v / tot) * 100).toFixed(1).padStart(5)} %  ${k}`));
  }
  }
}
console.log('\n[render-cost] summary: ' + summary.map((s) => `${s.name} ${(s.busy * 100).toFixed(0)} %`).join(' · '));
ws.close();
proc.kill();
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch {
  /* locked for a moment */
}
