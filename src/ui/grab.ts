/** GRAB: save what a panel shows — its canvases as one PNG, its tables as CSV (Bloomberg GRAB, Sierra "save image"). */

export function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** a displayed number as a spreadsheet reads it: plain minus, no thousands separators, no plus sign */
export function plainNumber(s: string): string {
  const t = s.trim().replace(/−/g, '-');
  return /^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?%?$/.test(t) ? t.replace(/[,+]/g, '') : s;
}

/** one CSV field: quoted when needed; text that a spreadsheet would run as a formula is neutralised */
export function csvField(s: string): string {
  let t = plainNumber(s.replace(/\s+/g, ' ').trim());
  if (/^[=@]/.test(t) || (/^[+-]/.test(t) && !/^[+-]?[\d.,]+[%a-zA-Z]{0,3}$/.test(t))) t = "'" + t;
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
export const tableCsv = (rows: string[][]) => rows.map((r) => r.map(csvField).join(',')).join('\n') + '\n';

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** The panel's canvases composed at their on-screen positions, with a caption. Resolves to what was saved. */
export async function grabPanel(root: HTMLElement, caption: string): Promise<'png' | 'csv' | null> {
  const file = `veltrix-${caption.replace(/[^A-Za-z0-9]+/g, '-')}-${stamp()}`;
  const cv = [...root.querySelectorAll('canvas')].filter((c) => c.clientWidth > 0 && c.clientHeight > 0 && c.width > 0);
  if (cv.length) {
    const rs = cv.map((c) => c.getBoundingClientRect());
    const x0 = Math.min(...rs.map((r) => r.left)),
      y0 = Math.min(...rs.map((r) => r.top));
    const w = Math.max(...rs.map((r) => r.right)) - x0,
      h = Math.max(...rs.map((r) => r.bottom)) - y0;
    const k = Math.max(...cv.map((c, i) => c.width / rs[i].width));
    const out = document.createElement('canvas');
    const top = 22;
    out.width = Math.round(w * k);
    out.height = Math.round((h + top) * k);
    const g = out.getContext('2d')!;
    g.scale(k, k);
    g.fillStyle = getComputedStyle(document.body).backgroundColor || '#0b0e13';
    g.fillRect(0, 0, w, h + top);
    g.fillStyle = '#c9d4e3';
    g.font = '12px sans-serif';
    g.fillText(`${caption} · ${new Date().toLocaleString()}`, 8, 15);
    cv.forEach((c, i) => g.drawImage(c, rs[i].left - x0, rs[i].top - y0 + top, rs[i].width, rs[i].height));
    const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'));
    if (blob) {
      download(file + '.png', blob);
      return 'png';
    }
  }
  return saveTables(root, file) ? 'csv' : null;
}

function saveTables(root: HTMLElement, file: string): boolean {
  const ts = [...root.querySelectorAll('table')].filter((t) => t.rows.length > 1);
  if (!ts.length) return false;
  const text = ts.map((t) => tableCsv([...t.rows].map((r) => [...r.cells].map((c) => c.textContent ?? '')))).join('\n');
  download(file + '.csv', new Blob([text], { type: 'text/csv' }));
  return true;
}
/** the panel's tables as CSV, as displayed */
export const grabTables = (root: HTMLElement, caption: string) => saveTables(root, `veltrix-${caption.replace(/[^A-Za-z0-9]+/g, '-')}-${stamp()}`);
