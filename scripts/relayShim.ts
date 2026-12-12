/** Node scripts have no page: send /proxy/data/<id>/… requests straight to their upstream (Node has no CORS) */
import BASES from '../config/data-proxy.json';
const realFetch = globalThis.fetch;
globalThis.fetch = ((u: any, o?: any) => {
  const s = String(u);
  const m = /^\/proxy\/data\/([a-z0-9]+)\/(.*)$/.exec(s);
  return realFetch(m ? (BASES as Record<string, string>)[m[1]] + m[2] : s, { ...o, headers: { ...(o?.headers ?? {}), 'User-Agent': 'Mozilla/5.0' } });
}) as typeof fetch;
export {};
