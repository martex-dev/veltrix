import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting } from '../hooks';
import { C, MONO, clear, hline, axisLabel } from '../canvas/draw';
import { profileFromTrades, tpoFromTrades, TPO_LETTERS } from '../../engines/profile';
import { fmtPrice, fmtSize } from '../../core/format';
import { Badge, Num, Seg, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

export default function ProfilePanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [kind, setKind] = useSetting<'volume' | 'delta' | 'tpo'>(st, update, 'kind', 'volume');
  const [period, setPeriod] = useSetting<'session' | 'hours' | 'anchor'>(st, update, 'period', 'hours');
  const [anchor, setAnchor] = useSetting(st, update, 'anchor', new Date(Date.now() - 2 * 3600_000).toISOString().slice(0, 16));
  const [hours, setHours] = useSetting(st, update, 'hours', 1);
  const [rows, setRows] = useSetting(st, update, 'rows', 80);
  const [va, setVa] = useSetting(st, update, 'va', 70);
  const [tpoMin, setTpoMin] = useSetting(st, update, 'tpoMin', 5);
  const canvas = useCanvas(() => poke());
  let last = 0;
  const poke = useRaf(
    () => draw(),
    () => {
      if (Date.now() - last > 1000) {
        last = Date.now();
        return true;
      }
      return false;
    },
    2,
  );

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (!s || !s.store.length) return;
    const tick = s.inst.tickSize;
    const now = s.now();
    const t0 = period === 'session' ? Math.floor(now / 86400000) * 86400000 : period === 'anchor' ? new Date(anchor).getTime() : now - hours * 3600_000;
    // honesty: the profile only covers trades loaded in this session
    const loadedFrom = s.store.firstTs();
    const partial = t0 < loadedFrom;
    // price range → step so that the profile has ~`rows` rows
    let lo = Infinity,
      hi = -Infinity;
    for (let k = s.store.lowerBound(t0); k < s.store.length; k++) {
      const pr = s.store.price[s.store.idx(k)];
      lo = Math.min(lo, pr);
      hi = Math.max(hi, pr);
    }
    if (!isFinite(lo)) return;
    const step = Math.max(1, Math.round((hi - lo) / tick / rows));
    const axW = 66;
    const plotW = w - axW;
    const loR = Math.floor(lo / tick / step) * step,
      hiR = Math.floor(hi / tick / step) * step;
    const nR = (hiR - loR) / step + 1;
    const rh = Math.max(2, Math.min(18, (h - 30) / nR));
    const top = (h - nR * rh) / 2;
    const Y = (r: number) => top + ((hiR - r) / step) * rh;
    ctx.font = `10px ${MONO}`;
    if (kind === 'tpo') {
      const t = tpoFromTrades(s.store, t0, now, tick, step, tpoMin * 60_000, 2, va / 100);
      const cw = Math.max(5, Math.min(11, plotW / Math.max(1, Math.max(...[...t.rows.values()].map((a) => a.length)) + 2)));
      for (const [r, arr] of t.rows) {
        const y = Y(r);
        const inVa = r <= t.vah && r >= t.val;
        arr.forEach((per, k) => {
          ctx.fillStyle = r === t.poc ? C.acc2 : inVa ? `hsl(${170 + (per / Math.max(1, t.periods)) * 90},60%,${inVa ? 55 : 35}%)` : '#3c4757';
          if (rh >= 9) {
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillText(TPO_LETTERS[per % TPO_LETTERS.length], 6 + k * cw, y + rh / 2);
          } else ctx.fillRect(6 + k * cw, y + 0.5, cw - 1, rh - 1);
        });
        if (t.singlePrints.includes(r)) {
          ctx.fillStyle = C.vio;
          ctx.fillRect(1, y, 3, rh - 1);
        }
      }
      // IB
      if (isFinite(t.ibHigh)) {
        ctx.fillStyle = C.info;
        ctx.fillRect(plotW - 4, Y(t.ibHigh), 3, Y(t.ibLow) - Y(t.ibHigh) + rh);
      }
      for (const [lab, r, col] of [['POC', t.poc, C.acc2], ['VAH', t.vah, C.info], ['VAL', t.val, C.info]] as const) {
        hline(ctx, Y(r) + rh / 2, 0, plotW, col, [4, 3]);
        axisLabel(ctx, plotW + 1, Y(r) + rh / 2, `${lab} ${fmtPrice(r * tick, tick)}`, col, '#000', axW - 2);
      }
      ctx.fillStyle = C.tx3;
      ctx.textAlign = 'left';
      ctx.fillText(`${t.periods} periods × ${tpoMin}m · IB=${TPO_LETTERS[0]}${TPO_LETTERS[1]} · single prints ${t.singlePrints.length}`, 6, h - 8);
      return;
    }
    const vp = profileFromTrades(s.store, t0, now, tick, step, va / 100);
    let maxD = 0;
    for (const r of vp.rows.values()) maxD = Math.max(maxD, Math.abs(r.buy - r.sell));
    for (const [r, row] of vp.rows) {
      const y = Y(r);
      const inVa = r <= vp.vah && r >= vp.val;
      if (kind === 'volume') {
        const wv = (row.vol / vp.maxVol) * (plotW - 8);
        ctx.fillStyle = r === vp.poc ? 'rgba(245,181,68,0.85)' : inVa ? 'rgba(90,169,255,0.55)' : 'rgba(90,169,255,0.25)';
        ctx.fillRect(4, y + 0.5, wv, rh - 1);
        ctx.fillStyle = C.buyA(0.6);
        ctx.fillRect(4, y + rh - 2.5, wv * (row.buy / row.vol), 2);
        if (rh >= 11) {
          ctx.fillStyle = C.tx2;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(fmtSize(row.vol), 8 + wv, y + rh / 2);
        }
      } else {
        const d = row.buy - row.sell;
        const mid = plotW / 2;
        const wv = maxD ? (Math.abs(d) / maxD) * (mid - 6) : 0;
        ctx.fillStyle = d >= 0 ? C.buyA(0.7) : C.sellA(0.7);
        ctx.fillRect(d >= 0 ? mid : mid - wv, y + 0.5, wv, rh - 1);
      }
    }
    for (const r of vp.hvn) hline(ctx, Y(r) + rh / 2, 0, plotW, 'rgba(143,123,255,0.5)', [2, 2]);
    for (const r of vp.lvn) hline(ctx, Y(r) + rh / 2, 0, plotW, 'rgba(255,111,168,0.4)', [1, 3]);
    for (const [lab, r, col] of [['POC', vp.poc, C.acc2], ['VAH', vp.vah, C.info], ['VAL', vp.val, C.info]] as const) {
      hline(ctx, Y(r) + rh / 2, 0, plotW, col, [4, 3]);
      axisLabel(ctx, plotW + 1, Y(r) + rh / 2, fmtPrice(r * tick, tick), col, '#000', axW - 2);
    }
    const lastPx = s.store.price[s.store.idx(s.store.length - 1)];
    axisLabel(ctx, plotW + 1, Y(Math.floor(lastPx / tick / step) * step) + rh / 2, fmtPrice(lastPx, tick), C.acc, '#000', axW - 2);
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'left';
    ctx.fillText(`vol ${fmtSize(vp.total)} · ${step}t rows · HVN ${vp.hvn.length} (violet) · LVN ${vp.lvn.length} (pink)`, 6, h - 8);
    if (partial) {
      ctx.fillStyle = C.acc2;
      ctx.fillText(`⚠ anchor precedes loaded trades — profile starts ${new Date(loadedFrom).toLocaleTimeString()}`, 6, 14);
    }
  }

  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="calculated" />
        <Seg value={kind} options={['volume', 'delta', 'tpo']} onChange={(v) => (setKind(v), poke())} labels={{ volume: 'Volume', delta: 'Delta', tpo: 'TPO' }} />
        <Seg value={period} options={['hours', 'session', 'anchor']} onChange={setPeriod} labels={{ hours: 'Last N h', session: 'UTC day', anchor: 'Anchored' }} />
        {period === 'hours' && <Num value={hours} step={0.25} min={0.25} max={24} w={50} onChange={setHours} />}
        {period === 'anchor' && <input type="datetime-local" value={anchor} onChange={(e) => (setAnchor(e.target.value), poke())} title="Anchor: profile from this time to now" />}
        <label>
          rows <Num value={rows} min={10} max={400} w={50} onChange={setRows} />
        </label>
        <label>
          VA <Num value={va} min={10} max={99} w={42} onChange={setVa} />%
        </label>
        {kind === 'tpo' && (
          <label>
            period <Num value={tpoMin} min={1} max={60} w={42} onChange={setTpoMin} />m
          </label>
        )}
        <span className="dim" title="Profiles are computed from trades loaded in this session (live + backfill)">
          {s ? `${s.store.length.toLocaleString()} trades` : ''}
        </span>
      </div>
      <div className="canvas-host">
        <canvas ref={canvas.ref} />
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
    </>
  );
}
