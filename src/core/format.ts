/** Number / time formatting tuned for dense professional tables. */

export function decimalsForTick(tick: number): number {
  if (tick >= 1) return 0;
  const s = tick.toString();
  if (s.includes('e-')) return parseInt(s.split('e-')[1], 10);
  const d = s.split('.')[1];
  return d ? d.length : 0;
}

export function fmtPrice(p: number, tick: number): string {
  if (!isFinite(p)) return '—';
  return p.toFixed(decimalsForTick(tick));
}

/** price of unknown tick: at least 5 significant digits, at least 2 decimals, never an exponent (0.00001234) */
export function fmtPx(p: number): string {
  if (!isFinite(p)) return '—';
  const a = Math.abs(p);
  const d = a === 0 ? 2 : Math.max(2, 4 - Math.floor(Math.log10(a)));
  return p.toFixed(Math.min(12, d));
}

/** compact size: 1234 -> 1.23K */
export function fmtSize(v: number, digits = 2): string {
  if (!isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e12) return (v / 1e12).toFixed(digits) + 'T';
  if (a >= 1e9) return (v / 1e9).toFixed(digits) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(digits) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(digits - 1 < 0 ? 0 : digits - 1) + 'K';
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return '0';
  return v.toPrecision(2);
}

export function fmtUsd(v: number, digits = 2): string {
  if (!isFinite(v)) return '—';
  const sign = v < 0 ? '-' : '';
  return sign + '$' + fmtSize(Math.abs(v), digits);
}

export function fmtPct(v: number, digits = 2, signed = true): string {
  if (!isFinite(v)) return '—';
  const s = (v * 100).toFixed(digits) + '%';
  return signed && v > 0 ? '+' + s : s;
}

export function fmtNum(v: number, digits = 2): string {
  if (!isFinite(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function fmtTime(ts: number, ms = false): string {
  const d = new Date(ts);
  const base = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return ms ? `${base}.${pad(d.getMilliseconds(), 3)}` : base;
}

export function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtDateTime(ts: number): string {
  return `${fmtDate(ts)} ${fmtTime(ts)}`;
}

export function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms.toFixed(0)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = s / 60;
  if (m < 60) return `${m.toFixed(1)}m`;
  const h = m / 60;
  if (h < 48) return `${h.toFixed(1)}h`;
  return `${(h / 24).toFixed(1)}d`;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
