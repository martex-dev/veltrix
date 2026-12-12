/**
 * End-to-end smoke suite — drives the real desktop app over the Chrome DevTools Protocol.
 *
 *   npm run e2e               → Electron from node_modules against dist/ (run `npm run build` first; the script does)
 *   node scripts/e2e.mjs --app <exe> → an installed copy
 *   npm run e2e -- --packaged → the portable build in release/ (run `npm run package` first)
 *
 * No extra dependencies (no Playwright download): Electron is started with
 * --remote-debugging-port and a throw-away --user-data-dir, so the user's own layouts,
 * paper account and recordings are never touched. Needs internet (live public market data).
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv.includes('--packaged');
/** an installed copy or another build to test */
const appExe = process.argv.includes('--app') ? process.argv[process.argv.indexOf('--app') + 1] : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
}

// ── launch ──
const port = await freePort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'veltrix-e2e-'));
let cmd, args;
if (appExe) {
  cmd = appExe;
  args = [];
} else if (packaged) {
  // the build folder for this OS/arch (release/ may also hold the .zip from package:zip)
  const dir = [`Veltrix-${process.platform}-${process.arch}`].find((d) => fs.existsSync(path.join(ROOT, 'release', d)) && fs.statSync(path.join(ROOT, 'release', d)).isDirectory());
  if (!dir) throw new Error('no release/ build — run `npm run package`');
  cmd = path.join(ROOT, 'release', dir, process.platform === 'win32' ? 'Veltrix.exe' : process.platform === 'darwin' ? 'Veltrix.app/Contents/MacOS/Electron' : 'veltrix');
  args = [];
} else {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) throw new Error('dist/ missing — run `npm run build`');
  cmd = createRequire(import.meta.url)('electron'); // path of the electron binary
  args = [path.join(ROOT, 'electron/main.cjs')];
}
args.push(`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`);
// any free port and no updates: the user's own copy may be running
const env = { ...process.env, VELTRIX_PORT: '0', VELTRIX_NO_UPDATE: '1' };
delete env.VELTRIX_URL; // always test the built app
const proc = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
let procOut = '';
proc.stdout.on('data', (d) => (procOut += d));
proc.stderr.on('data', (d) => (procOut += d));

// ── minimal CDP client ──
const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pend = new Map();
  const exceptions = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) {
      pend.get(d.id)(d);
      pend.delete(d.id);
    } else if (d.method === 'Runtime.exceptionThrown') exceptions.push(d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text);
  };
  const ready = new Promise((r) => (ws.onopen = r));
  const send = async (method, params = {}) => {
    await ready;
    const i = ++id;
    ws.send(JSON.stringify({ id: i, method, params }));
    return new Promise((r) => pend.set(i, r));
  };
  return {
    exceptions,
    send,
    close: () => ws.close(),
    eval: async (expression) => {
      const d = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (d.result?.exceptionDetails) throw new Error(d.result.exceptionDetails.exception?.description ?? d.result.exceptionDetails.text);
      return d.result?.result?.value;
    },
  };
}
async function until(fn, timeoutMs, everyMs = 500) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(everyMs);
  }
  throw new Error(`timed out (${timeoutMs} ms)${last instanceof Error ? ': ' + last.message : ''}`);
}

// ── tests ──
const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, info });
    console.log(`  ✓ ${name}${info ? ` — ${info}` : ''} (${Date.now() - t0} ms)`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, info: String(e?.message ?? e) });
    console.log(`  ✗ ${name} — ${e?.message ?? e}`);
  }
}

console.log(`[e2e] ${appExe ? appExe : packaged ? 'packaged build' : 'electron + dist'} · CDP port ${port} · profile ${profile}`);
let main;
try {
  const page = await until(async () => (await targets()).find((t) => t.type === 'page' && !t.url.startsWith('devtools')), 30_000);
  main = connect(page.webSocketDebuggerUrl);
  await main.send('Runtime.enable');

  await test('boots the workstation', async () => {
    await until(() => main.eval(`document.title === 'VELTRIX' && document.querySelectorAll('.wstab').length > 1`), 20_000);
    return `served from ${new URL(page.url).origin}`;
  });

  await test('receives live market data (trades + synced book)', async () =>
    until(
      () =>
        main.eval(`(() => { const s = window.__veltrixShared?.sessions?.all().find((x) => x.store.length > 0 && x.book.ready); return s ? s.id + ': ' + s.store.length + ' trades, spread ' + (s.book.toPrice(s.book.bestAsk) - s.book.toPrice(s.book.bestBid)).toFixed(2) : false; })()`),
      45_000,
    ));

  await test('every workspace renders without crashed panels', async () => {
    const names = await main.eval(`[...document.querySelectorAll('.wstab')].map((t) => t.textContent.replace('✕', '').trim()).filter((n) => n)`);
    const crashed = [];
    for (let i = 0; i < names.length; i++) {
      await main.eval(`[...document.querySelectorAll('.wstab')][${i}].click(); 1`);
      await sleep(2500);
      const bad = await main.eval(`[...document.querySelectorAll('.err')].map((e) => e.textContent).filter((t) => /crashed/.test(t))`);
      for (const b of bad) crashed.push(`${names[i]}: ${b}`);
    }
    await main.eval(`[...document.querySelectorAll('.wstab')][0].click(); 1`);
    if (crashed.length) throw new Error(crashed.join('; '));
    return `${names.length} workspaces: ${names.join(', ')}`;
  });

  await test('every other preset can be created and renders', async () => {
    const have = await main.eval(`[...document.querySelectorAll('.wstab')].map((t) => t.textContent.replace('✕', '').trim())`);
    await main.eval(`document.querySelector('.wstab[aria-label="New workspace"]').click(); 1`);
    const presets = await main.eval(`[...document.querySelectorAll('.menu .mh')][0] ? [...document.querySelectorAll('.menu .mh')[0].parentElement.querySelectorAll('.mi')].map((m) => m.textContent.trim()).filter((t) => !/…|Import|Export/.test(t)) : []`);
    await main.eval(`document.querySelector('.menu')?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); document.querySelector('.wstab[aria-label="New workspace"]').click(); 1`);
    const todo = presets.filter((p) => !have.includes(p));
    const crashed = [];
    for (const p of todo) {
      await main.eval(`(() => { if (!document.querySelector('.menu')) document.querySelector('.wstab[aria-label="New workspace"]').click(); return 1; })()`);
      await sleep(150);
      await main.eval(`[...document.querySelectorAll('.menu .mi')].find((m) => m.textContent.trim() === ${JSON.stringify(p)}).click(); 1`);
      await sleep(3000);
      const bad = await main.eval(`[...document.querySelectorAll('.err')].map((e) => e.textContent).filter((t) => /crashed/.test(t))`);
      for (const b of bad) crashed.push(`${p}: ${b}`);
    }
    await main.eval(`[...document.querySelectorAll('.wstab')][0].click(); 1`);
    if (!todo.length) throw new Error(`no extra presets found in the menu (${presets.join(', ')})`);
    if (crashed.length) throw new Error(crashed.join('; '));
    return `created ${todo.join(', ')}`;
  });

  await test('pop-out window shares the main window feed', async () => {
    const id = await main.eval(`window.__veltrixShared.sessions.all().find((x) => x.store.length > 0).id`);
    const refs0 = await main.eval(`window.__veltrixShared.sessions.get(${JSON.stringify(id)}).refs`);
    await main.eval(`window.open(location.pathname + '?popout=dom&symbol=' + encodeURIComponent(${JSON.stringify(id)}), '_blank'); 1`);
    const popT = await until(async () => (await targets()).find((t) => t.type === 'page' && t.url.includes('popout=')), 15_000);
    const pop = connect(popT.webSocketDebuggerUrl);
    const footer = await until(() => pop.eval(`document.querySelector('.popout-conn')?.textContent`), 15_000);
    const refs1 = await until(async () => {
      const r = await main.eval(`window.__veltrixShared.sessions.get(${JSON.stringify(id)}).refs`);
      return r > refs0 ? r : false;
    }, 15_000);
    await pop.eval(`window.close(); 1`).catch(() => {});
    pop.close();
    const refs2 = await until(async () => {
      const r = await main.eval(`window.__veltrixShared.sessions.get(${JSON.stringify(id)}).refs`);
      return r === refs0 ? r : false;
    }, 10_000);
    if (!/shared/.test(footer)) throw new Error(`footer says "${footer}"`);
    return `refs ${refs0} → ${refs1} → ${refs2}, footer "${footer.trim()}"`;
  });

  await test('simulated market order fills against the live book', async () => {
    const r = await main.eval(`(() => {
      const s = window.__veltrixShared.sessions.all().find((x) => x.book.ready && x.store.length > 0);
      const p = window.__veltrixShared.paper;
      const o = p.place({ symbol: s.id, side: 'buy', type: 'market', qty: s.inst.lotSize * 10, reduceOnly: false, postOnly: false, tif: 'IOC' }, s.book, Date.now());
      const pos = p.positions.get(s.id)?.qty ?? 0;
      p.flatten(s.id, s.book, Date.now());
      return { status: o.status, pos, after: p.positions.get(s.id)?.qty ?? 0, fills: p.fills.length };
    })()`);
    if (r.status !== 'filled' || !(r.pos > 0) || r.after !== 0) throw new Error(JSON.stringify(r));
    return `filled, position ${r.pos}, flattened, ${r.fills} fills`;
  });

  await test('news proxy serves an allow-listed feed and refuses others', async () => {
    // a feed may refuse us for a while (429 after several runs): one that answers proves the proxy works
    const feeds = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'config/news-feeds.json'), 'utf8')));
    const got = [];
    for (const f of feeds) {
      got.push(`${f} ${await main.eval(`fetch('/proxy/news/${f}').then((r) => r.status)`)}`);
      if (got.at(-1).endsWith(' 200')) break;
    }
    const bad = await main.eval(`fetch('/proxy/news/not-a-feed').then((r) => r.status)`);
    if (!got.at(-1).endsWith(' 200') || bad !== 404) throw new Error(`${got.join(', ')}, unknown ${bad}`);
    return `${got.join(', ')}, unknown 404`;
  });

  await test('data relay reaches the listed public sources and refuses others', async () => {
    const probe = (u) => main.eval(`fetch(${JSON.stringify(u)}).then(async (r) => r.status + ' ' + (await r.text()).length)`);
    const got = {
      bitfinex: await probe('/proxy/data/bitfinex/ticker/tBTCUSD'),
      bitstamp: await probe('/proxy/data/bitstamp/trading-pairs-info/'),
      yahoo: await probe('/proxy/data/yahoo/%5EGSPC?range=5d&interval=1d'),
      treasury: await probe(`/proxy/data/treasury/${new Date().getUTCFullYear()}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${new Date().getUTCFullYear()}&page&_format=csv`),
    };
    const unknown = await probe('/proxy/data/evil/x');
    const traversal = await probe('/proxy/data/yahoo/..%2F..%2Fx');
    const ok = Object.values(got).filter((s) => s.startsWith('200 ')).length;
    const line = `${Object.entries(got).map(([k, v]) => `${k} ${v.split(' ')[0]}`).join(', ')}, unknown ${unknown.split(' ')[0]}, traversal ${traversal.split(' ')[0]}`;
    // one upstream may be down for a while; the relay works if most answer and the refusals hold
    if (ok < 3 || !unknown.startsWith('404') || traversal.startsWith('200')) throw new Error(line);
    return line;
  });

  const press = async (key, vk, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await main.send('Input.dispatchKeyEvent', { type, key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  };
  // key events only reach a focused page: emulate focus so the run does not depend on the OS window focus
  const focus = async () => {
    await main.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await main.send('Page.bringToFront');
  };

  await test('command palette: opens, keyboard selection stays in view, runs a command', async () => {
    await focus();
    await press('k', 75, 2);
    await until(() => main.eval(`!!document.querySelector('.palette input')`), 5000);
    for (let i = 0; i < 25; i++) await press('ArrowDown', 40);
    const inView = await main.eval(`(() => { const l = document.querySelector('.palette .items').getBoundingClientRect(), s = document.querySelector('.palette .it.sel').getBoundingClientRect(); return s.top >= l.top - 1 && s.bottom <= l.bottom + 1; })()`);
    if (!inView) throw new Error('the selected entry is out of view');
    const n = await main.eval(`document.querySelectorAll('.panelbody').length`);
    await main.send('Input.insertText', { text: 'DES' });
    await until(() => main.eval(`document.querySelector('.palette .it.sel .k')?.textContent === 'DES'`), 5000);
    await press('Enter', 13);
    await until(() => main.eval(`!document.querySelector('.palette') && document.body.innerText.includes('Instrument Description')`), 5000);
    return `${n} → ${await main.eval(`document.querySelectorAll('.panelbody').length`)} panels`;
  });

  await test('a workspace can be renamed (Electron has no window.prompt)', async () => {
    await focus();
    await main.eval(`document.querySelector('.wstab').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 1`);
    await until(() => main.eval(`document.activeElement?.closest('dialog.ask') ? 1 : 0`), 5000);
    await main.send('Input.insertText', { text: 'Renamed' });
    await main.eval(`document.querySelector('dialog.ask form').requestSubmit(document.querySelector('dialog.ask button[value=ok]')); 1`);
    await until(() => main.eval(`document.querySelector('.wstab').textContent.startsWith('Renamed') && !document.querySelector('dialog')`), 5000);
    return 'renamed';
  });

  /** type into the Bloomberg-style command line and press Enter (real key events over CDP) */
  const command = async (text) => {
    await focus();
    await main.eval(`(() => { const i = document.querySelector('.cmdline input'); i.focus(); i.select(); return 1; })()`);
    await main.send('Input.insertText', { text });
    for (const type of ['keyDown', 'keyUp']) await main.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  };

  await test('command line: MB ETH opens a cross-venue Multibook', async () => {
    await command('MB ETH');
    return until(
      () => main.eval(`(() => { const s = window.__veltrixShared.sessions.get('AGG:ETH'); return s && s.book.ready ? 'AGG:ETH book ready, venues ' + (s.feed?.venues ?? []).map((v) => v.split(':')[0]).join('+') : false; })()`),
      40_000,
    );
  });

  await test('every panel type opens without crashing', async () => {
    const reg = fs.readFileSync(path.join(ROOT, 'src/ui/panels/registry.tsx'), 'utf8');
    const types = [...reg.matchAll(/\{ type: '([a-z0-9]+)', mnemonic: '([A-Z0-9]+)'.*?symbolKind: '(\w+)'/g)].map((m) => ({ type: m[1], key: m[2], kind: m[3] }));
    if (types.length < 40) throw new Error(`only ${types.length} panel types found`);
    const id = await main.eval(`window.__veltrixShared.sessions.all().find((x) => x.id.startsWith('BINANCEF:') && x.store.length > 0).id`);
    const url = (t) => `/?popout=${t.type}&symbol=${encodeURIComponent(id)}`;
    await main.eval(`window.__pw = window.open(${JSON.stringify(url(types[0]))}, '_blank'); 1`);
    const popT = await until(async () => (await targets()).find((t) => t.type === 'page' && t.url.includes('popout=')), 15_000);
    const pop = connect(popT.webSocketDebuggerUrl);
    await pop.send('Runtime.enable');
    const bad = [];
    for (const t of types) {
      pop.exceptions.length = 0;
      await pop.eval(`location.href = ${JSON.stringify(url(t))}; 1`).catch(() => {});
      await sleep(400);
      const txt = await until(() => pop.eval(`document.readyState === 'complete' && location.search.includes('popout=${t.type}&') && document.querySelector('.panelbody')?.children.length ? document.body.innerText : ''`), 15_000, 200).catch(() => null);
      await sleep(900);
      const err = await pop.eval(`[...document.querySelectorAll('.err')].map((e) => e.textContent).filter((x) => /crashed/.test(x)).join('; ')`).catch((e) => String(e));
      if (txt === null) bad.push(`${t.key}: nothing shown`);
      if (err) bad.push(`${t.key}: ${err}`);
      if (pop.exceptions.length) bad.push(`${t.key}: ${pop.exceptions[0].split('\n')[0]}`);
    }
    await pop.eval(`window.close(); 1`).catch(() => {});
    pop.close();
    if (bad.length) throw new Error(bad.join(' | '));
    return `${types.length} panels`;
  });

  await test('spreadsheet reads live prices', async () => {
    await command('SHEET');
    await until(() => main.eval(`!!document.querySelector('[aria-label="Template"]')`), 10_000);
    await main.eval(`(() => { const s = document.querySelector('[aria-label="Template"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'Market monitor'); s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    return until(() => main.eval(`(() => { const v = (a) => document.querySelector('.sheet [data-a="' + a + '"]')?.textContent ?? ''; return +v('B2') > 0 && /%/.test(v('C2')) && /B|M/.test(v('D9')) ? 'BTC ' + v('B2') + ', RSI ' + v('G2') : false; })()`), 30_000).catch(async () => {
      // say what the sheet showed instead
      throw new Error('sheet shows: ' + (await main.eval(`['B2','C2','D2','E2','F2','G2','C9','D9'].map((a) => a + '=' + (document.querySelector('.sheet [data-a="' + a + '"]')?.textContent ?? 'none')).join(' ')`)));
    });
  });

  await test('a script runs in its worker and draws', async () => {
    await command('SCRIPT');
    await until(() => main.eval(`!!document.querySelector('[aria-label="Open a script"]')`), 10_000);
    await main.eval(`(() => { const s = document.querySelector('[aria-label="Open a script"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'eBook imbalance'); s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(500);
    await main.eval(`document.querySelector('button[aria-label="Run script"]').click(); 1`);
    const st = await until(() => main.eval(`(() => { const t = document.querySelector('[aria-label="Open a script"]').parentElement.innerText; return /running on/.test(t) ? t.match(/running on [^ ]+/)[0] : false; })()`), 30_000);
    await sleep(2500);
    const ended = await main.eval(`!document.querySelector('button[aria-label="Stop script"]')`);
    if (ended) throw new Error('the script ended by itself');
    await main.eval(`document.querySelector('button[aria-label="Stop script"]').click(); 1`);
    return st;
  });

  await test('replay: downloads history, and step → rewind → step reproduces the same state', async () => {
    await command('REPLAY');
    await until(() => main.eval(`!![...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'load')`), 15_000);
    // 5 minutes of trades ending 2 h ago keeps the download small
    await main.eval(`(() => {
      const panel = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'load').closest('.ptools');
      const dt = panel.querySelector('input[type=datetime-local]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const start = new Date(Date.now() - 2 * 3600_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      set.call(dt, start); dt.dispatchEvent(new Event('input', { bubbles: true }));
      const num = [...panel.querySelectorAll('input')].find((i) => i !== dt && i.type !== 'datetime-local');
      set.call(num, '5'); num.dispatchEvent(new Event('input', { bubbles: true })); num.dispatchEvent(new Event('change', { bubbles: true }));
      return 1;
    })()`);
    await sleep(300);
    await main.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'load').click(); 1`);
    const id = await until(() => main.eval(`(window.__veltrixShared.sessions.all().find((s) => s.id.startsWith('REPLAY:'))?.id) || false`), 90_000, 1000);
    const click = (label) => main.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)}).click(); 1`);
    const state = () =>
      main.eval(`(() => { const s = window.__veltrixShared.sessions.get(${JSON.stringify(id)}); const n = s.store.length; return n + '|' + (n ? s.store.price[s.store.idx(n - 1)] : '') + '|' + s.tape.prints.length + '|' + s.now(); })()`);
    await until(() => main.eval(`!![...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '+1m')`), 10_000);
    await click('Rewind');
    await sleep(300);
    await click('+1m');
    await click('+1m');
    await sleep(500);
    const a = await state();
    await click('Rewind');
    await sleep(300);
    await click('+1m');
    await click('+1m');
    await sleep(500);
    const b = await state();
    if (a !== b) throw new Error(`state differs after rewind: ${a} vs ${b}`);
    if (+a.split('|')[0] <= 0) throw new Error('no trades replayed');
    return `${id}: ${a.split('|')[0]} trades after 2 min, identical after rewind`;
  });

  await test('no uncaught exceptions', async () => {
    if (main.exceptions.length) throw new Error(main.exceptions.slice(0, 3).join(' | '));
    return '';
  });
} catch (e) {
  console.log(`  ✗ harness — ${e?.message ?? e}`);
  results.push({ name: 'harness', ok: false });
} finally {
  main?.close();
  proc.kill();
  await sleep(500);
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {
    /* Electron may still hold files for a moment */
  }
}
const failed = results.filter((r) => !r.ok);
console.log(`[e2e] ${results.length - failed.length}/${results.length} passed`);
if (failed.length && procOut) console.log('[e2e] app output (tail):\n' + procOut.split('\n').slice(-15).join('\n'));
process.exit(failed.length ? 1 : 0);
