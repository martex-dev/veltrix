/** Volume profiles drawn behind a chart's bars. */
import type { SessionProfile } from '../../engines/sessionProfiles';
import { fmtPx } from '../../core/format';
import { C, SANS, hline } from './draw';

type Ctx = CanvasRenderingContext2D;
const IN = 'rgba(122,167,217,0.22)',
  OUT = 'rgba(122,167,217,0.10)',
  POC = 'rgba(217,171,88,0.75)',
  VA = 'rgba(122,167,217,0.55)',
  HVN = 'rgba(157,143,224,0.65)',
  LVN = 'rgba(255,111,168,0.5)';

function bars(ctx: Ctx, q: SessionProfile, Y: (p: number) => number, at: (len: number) => number, w: number) {
  for (const [r, row] of q.vp.rows) {
    const y0 = Y((r + 1) * q.step),
      y1 = Y(r * q.step),
      L = (row.vol / q.vp.maxVol) * w;
    ctx.fillStyle = r === q.vp.poc ? 'rgba(217,171,88,0.35)' : r >= q.vp.val && r <= q.vp.vah ? IN : OUT;
    ctx.fillRect(at(L), y0, L, Math.max(1, y1 - y0 - (y1 - y0 > 3 ? 0.5 : 0)));
  }
}

/** one session: histogram from its left edge, levels across its width */
export function drawSessionProfile(ctx: Ctx, q: SessionProfile, o: { x0: number; x1: number; Y: (p: number) => number; nodes: boolean }) {
  const w = o.x1 - o.x0;
  bars(ctx, q, o.Y, () => o.x0, w * 0.7);
  hline(ctx, o.Y(q.poc), o.x0, o.x1, POC);
  if (w < 24) return;
  hline(ctx, o.Y(q.vah), o.x0, o.x1, VA, [4, 3]);
  hline(ctx, o.Y(q.val), o.x0, o.x1, VA, [4, 3]);
  if (!o.nodes || w < 60) return;
  for (const p of q.hvn) hline(ctx, o.Y(p), o.x0, o.x1, HVN, [8, 4]);
  for (const p of q.lvn) hline(ctx, o.Y(p), o.x0, o.x1, LVN, [1, 4]);
}

/** one profile along the right edge, with named levels */
export function drawSideProfile(ctx: Ctx, q: SessionProfile, o: { Y: (p: number) => number; x0: number; plotW: number; mainH: number; w: number; nodes: boolean; title: string }) {
  bars(ctx, q, o.Y, (L) => o.plotW - L, o.w);
  ctx.font = `9px ${SANS}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const rows: [string, number, string, number[]][] = [
    ['POC', q.poc, POC, []],
    ['VAH', q.vah, VA, [4, 3]],
    ['VAL', q.val, VA, [4, 3]],
  ];
  if (o.nodes) for (const [lab, list, col, dash] of [['HVN', q.hvn, HVN, [8, 4]], ['LVN', q.lvn, LVN, [1, 4]]] as const) for (const p of list) rows.push([lab, p, col, [...dash]]);
  for (const [lab, p, col, dash] of rows) {
    const y = o.Y(p);
    if (y < 0 || y > o.mainH) continue;
    const node = lab === 'HVN' || lab === 'LVN';
    hline(ctx, y, node ? o.plotW - o.w : o.x0, o.plotW, col, dash);
    ctx.fillStyle = lab === 'POC' ? C.acc2 : col;
    ctx.fillText(node ? lab : `${lab} ${fmtPx(p)}`, o.plotW - o.w + 2, y - 2);
  }
  ctx.fillStyle = C.tx3;
  ctx.fillText(`profile ${o.title}, estimated from candles`, o.plotW - o.w + 2, 12);
}
