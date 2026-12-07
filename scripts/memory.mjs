/**
 * Where a running Veltrix desktop app's memory goes (Chromium memory-infra dump).
 *
 *   node scripts/memory.mjs <remote-debugging-port>
 *
 * Start the app with --remote-debugging-port=<port> (render-cost, soak and background do), then run
 * this while it is up. Prints the renderer's allocators in MB, largest first. No dependencies.
 */
const port = process.argv[2];
if (!port) throw new Error('usage: node scripts/memory.mjs <remote-debugging-port>');
const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pend = new Map();
const events = [];
let complete;
const finished = new Promise((r) => (complete = r));
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) (pend.get(d.id)(d), pend.delete(d.id));
  if (d.method === 'Tracing.dataCollected') events.push(...d.params.value);
  if (d.method === 'Tracing.tracingComplete') complete();
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pend.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await send('Tracing.start', { traceConfig: { includedCategories: ['disabled-by-default-memory-infra', '__metadata'], excludedCategories: ['*'], memoryDumpConfig: { triggers: [] } }, transferMode: 'ReportEvents' });
await send('Tracing.requestMemoryDump', { levelOfDetail: 'detailed' });
await send('Tracing.end');
await finished;
ws.close();
const names = new Map(events.filter((e) => e.name === 'process_name').map((e) => [e.pid, e.args.name]));
const MB = (hex) => parseInt(hex ?? '0', 16) / 1048576;
for (const e of events.filter((x) => x.ph === 'v')) {
  const t = e.args.dumps.process_totals ?? {};
  console.log(`\n${names.get(e.pid) ?? 'process'} ${e.pid}: private ${MB(t.private_bytes).toFixed(0)} MB, resident ${MB(t.resident_set_bytes).toFixed(0)} MB`);
  const rows = Object.entries(e.args.dumps.allocators ?? {})
    .map(([k, v]) => [k, MB((v.attrs?.effective_size ?? v.attrs?.size)?.value), MB(v.attrs?.size?.value)])
    .filter(([k, , s]) => s >= 2 && k.split('/').length <= 4 && !/0x|global\//.test(k))
    .sort((a, b) => b[2] - a[2]);
  if (/Renderer/i.test(names.get(e.pid) ?? '')) for (const [k, , s] of rows.slice(0, 40)) console.log(`  ${s.toFixed(1).padStart(8)}  ${k}`);
}
