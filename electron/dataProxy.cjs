/**
 * Data relay for public market-data endpoints that send no CORS header (the page cannot read them
 * directly). Only the hosts and path prefixes in config/data-proxy.json are reachable, GET only:
 *
 *   /proxy/data/<id>/<path>?<query>  →  <base of id><path>?<query>
 *
 * The path may hold only URL-safe characters and never "..", so a request cannot leave its base.
 * Shared by the Vite dev server (vite.config.ts) and the desktop shell (electron/main.cjs).
 */
const BASES = require('../config/data-proxy.json');

const SAFE = /^[A-Za-z0-9._~^%:=,\-/]*$/;

/** the upstream URL for a relay path, or null when it is not allowed */
function proxyTarget(pathname, search) {
  const m = /^\/proxy\/data\/([a-z0-9]+)\/(.*)$/.exec(pathname);
  if (!m || !Object.hasOwn(BASES, m[1])) return null;
  const rest = m[2];
  if (!SAFE.test(rest) || rest.includes('..') || rest.includes('//') || rest.startsWith('/')) return null;
  const q = search || '';
  if (q && !/^\?[A-Za-z0-9._~^%:=,&\-+]*$/.test(q)) return null;
  const url = new URL(BASES[m[1]] + rest + q);
  // the base fixes the host; refuse anything that would change it
  if (url.origin !== new URL(BASES[m[1]]).origin) return null;
  return url.href;
}

/** answer one relay request on a Node http response */
async function relay(target, res) {
  try {
    const r = await fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0 (Veltrix market data)', Accept: 'application/json, text/csv, */*' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const body = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'max-age=20' });
    res.end(body);
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end(String((e && e.message) || e));
  }
}

module.exports = { proxyTarget, relay, BASES };
