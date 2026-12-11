/** SCRIPT — write and run JavaScript against the live market (Bookmap API / ACSIL / MotiveWave SDK, functional equivalent). */
import { Play, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSetting, useVersion } from '../hooks';
import { API_DOC, EXAMPLES } from '../../engines/script';
import { colorOf, drawRun, getRun, startScript, type Series } from '../scriptHost';
import { C, clear, xyChart } from '../canvas/draw';
import { fmtNum, fmtPx, fmtTime } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, useToasts, Tools } from '../components/common';
import { askText } from '../components/askText';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

const LS = 'veltrix.scripts.v1';
function library(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(LS) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
const FIRST = Object.keys(EXAMPLES)[0];
const SPANS: Record<string, number> = { '2 min': 120_000, '15 min': 900_000, '2 h': 7_200_000, all: Infinity };
const cut = (s: Series, t0: number): { xs: number[]; ys: number[] } => {
  let a = 0,
    b = s.t.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (s.t[m] < t0) a = m + 1;
    else b = m;
  }
  return { xs: s.t.slice(a), ys: s.v.slice(a) };
};

export default function ScriptPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const [code, setCode] = useSetting(p.settings, update, 'code', EXAMPLES[FIRST]);
  const [params, setParams] = useSetting<Record<string, number>>(p.settings, update, 'params', {});
  const [span, setSpan] = useSetting(p.settings, update, 'span', '15 min');
  const [view, setView] = useSetting<'code' | 'chart' | 'both'>(p.settings, update, 'view', 'both');
  const [sim, setSim] = useState(() => getRun(p.id)?.sim ?? false);
  const [help, setHelp] = useState(false);
  const [lib, setLib] = useState(library);
  const ranCode = useRef<string | null>(null);
  const run = getRun(p.id);
  useVersion(() => getRun(p.id)?.version ?? -1, 300);
  const drawn = useRef(-1);
  const live = run && run.status !== 'stopped';

  const go = (pr = params) => {
    ranCode.current = code;
    drawn.current = -1;
    startScript(p.id, symbol, code, pr, sim);
    poke();
  };
  // a script follows the panel's market
  useEffect(() => {
    const r = getRun(p.id);
    if (r && r.status !== 'stopped' && r.symbol !== symbol) go();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const cv = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = cv.get();
      if (!ci) return;
      const { ctx, w, h } = ci;
      clear(ctx, w, h);
      const r = getRun(p.id);
      drawn.current = r?.version ?? -1;
      if (!r || !r.price.t.length) return;
      const t1 = r.price.t[r.price.t.length - 1];
      const t0 = Number.isFinite(SPANS[span]) ? t1 - SPANS[span] : r.price.t[0];
      const panes = [...new Set(r.info.lines.map((l) => l.pane))].filter((x) => x !== 'price').slice(0, 6);
      const subH = panes.length ? Math.min(h * 0.6, panes.length * Math.max(70, h * 0.28)) / panes.length : 0;
      const topH = h - subH * panes.length;
      const xFmt = (t: number) => fmtTime(t);
      const on = r.info.lines.map((l, i) => ({ l, i, ...cut(r.lines[i], t0) }));
      const main = xyChart(
        ctx,
        { x: 0, y: 0, w, h: topH },
        [{ ...cut(r.price, t0), color: C.tx2 }, ...on.filter((x) => x.l.pane === 'price').map((x) => ({ xs: x.xs, ys: x.ys, color: colorOf(r, x.i) }))],
        { xFmt, yFmt: fmtPx, xRange: [t0, t1], title: `${r.symbol}${on.some((x) => x.l.pane === 'price') ? ` · ${on.filter((x) => x.l.pane === 'price').map((x) => x.l.name).join(', ')}` : ''}` },
      );
      if (main) drawRun(ctx, r, { X: main.X, Y: main.Y, t0, t1, w: main.pw, h: main.ph }, false);
      panes.forEach((name, k) => {
        const ls = on.filter((x) => x.l.pane === name);
        const last = ls.map((x) => (x.ys.length ? fmtNum(x.ys[x.ys.length - 1], 4) : '—'));
        xyChart(ctx, { x: 0, y: topH + k * subH, w, h: subH }, ls.map((x) => ({ xs: x.xs, ys: x.ys, color: colorOf(r, x.i) })), { xFmt, xRange: [t0, t1], title: ls.map((x, i) => `${x.l.name} ${last[i]}`).join('  ') });
      });
    },
    () => (getRun(p.id)?.version ?? -1) !== drawn.current,
    8,
  );
  useEffect(() => poke(), [span, view, poke]);

  const saveAs = async () => {
    const name = await askText('Save the script as');
    if (!name) return;
    const l = { ...library(), [name]: code };
    localStorage.setItem(LS, JSON.stringify(l));
    setLib(l);
    useToasts.getState().push(`Script saved: ${name}`);
  };
  const load = (k: string) => {
    const [from, name] = [k.slice(0, 1), k.slice(1)];
    if (from === 'x') {
      const l = library();
      delete l[name];
      localStorage.setItem(LS, JSON.stringify(l));
      setLib(l);
      return;
    }
    const c = from === 'e' ? EXAMPLES[name] : library()[name];
    if (c) update({ code: c, params: {} });
  };
  const status = !run ? '' : run.status === 'stopped' ? (run.error ? run.error : 'stopped') : run.status === 'starting' ? 'starting…' : `running on ${run.symbol}`;
  const chart = view !== 'code';
  const edit = view !== 'chart';
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        {live ? (
          <button className="on" aria-label="Stop script" onClick={() => run.stop()}>
            <Square /> Stop
          </button>
        ) : (
          <button aria-label="Run script" onClick={() => go()}>
            <Play /> Run
          </button>
        )}
        {live && ranCode.current !== null && ranCode.current !== code && <button onClick={() => go()}>restart with the changes</button>}
        <select value="" aria-label="Open a script" onChange={(e) => load(e.target.value)}>
          <option value="">open…</option>
          <optgroup label="Examples">
            {Object.keys(EXAMPLES).map((k) => (
              <option key={k} value={'e' + k}>
                {k}
              </option>
            ))}
          </optgroup>
          {Object.keys(lib).length > 0 && (
            <>
              <optgroup label="Saved">
                {Object.keys(lib).map((k) => (
                  <option key={k} value={'s' + k}>
                    {k}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Delete">
                {Object.keys(lib).map((k) => (
                  <option key={k} value={'x' + k}>
                    {k}
                  </option>
                ))}
              </optgroup>
            </>
          )}
        </select>
        <button className="ghost" onClick={() => void saveAs()}>
          save as…
        </button>
        <span title="Let the script place orders on the simulated account. Off each time the app starts.">
          <Check
            v={sim}
            set={(v) => {
              setSim(v);
              if (run) run.sim = v;
            }}
            label="SIM orders"
          />
        </span>
        <span className="sep" />
        <Seg value={view} options={['code', 'both', 'chart']} onChange={setView} labels={{ code: 'Code', both: 'Both', chart: 'Chart' }} />
        {chart && <Seg value={span} options={Object.keys(SPANS)} onChange={setSpan} />}
        <button className={help ? 'on' : 'ghost'} onClick={() => setHelp(!help)}>
          help
        </button>
        <Badge kind="calculated" title="Whatever the script computes. It runs in its own thread without access to the network; still, only run code you understand." />
        <span className={run?.status === 'stopped' && run.error ? 'err' : 'dim'}>{status}</span>
      </Tools>
      {run && run.info.params.length > 0 && (
        <div className="ptools">
          {run.info.params.map((q) => (
            <label key={q.name}>
              {q.name} <Num value={params[q.name] ?? q.def} min={q.min} max={q.max} step={q.step ?? 1} w={64} onChange={(v) => {
                const n = { ...params, [q.name]: v };
                setParams(n);
                if (live) go(n);
              }} />
            </label>
          ))}
          <span className="dim">a change restarts the script</span>
        </div>
      )}
      {help && (
        <div className="scroll" style={{ maxHeight: 200, flex: 'none', padding: '4px 8px', borderBottom: '1px solid var(--line)', fontSize: 11 }}>
          {API_DOC.map(([k, v]) => (
            <div key={k}>
              <span className="mono">{k}</span> <span className="dim">{v}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grow" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {edit && (
          <textarea
            className="mono"
            style={{ flex: chart ? '0 0 45%' : 1, resize: 'none', tabSize: 2, whiteSpace: 'pre', overflow: 'auto', fontSize: 12, lineHeight: 1.45 }}
            aria-label="Script"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go();
              if (e.key === 'Tab' && !e.shiftKey) {
                e.preventDefault();
                const el = e.currentTarget,
                  a = el.selectionStart,
                  b = el.selectionEnd;
                setCode(code.slice(0, a) + '  ' + code.slice(b));
                requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2));
              }
            }}
          />
        )}
        {chart && (
          <div className="canvas-host" style={{ flex: 1, minHeight: 80 }}>
            <canvas ref={cv.ref} role="img" aria-label="Script output" />
            {!run && <div className="empty" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>Press Run. Price lines and marks also appear on charts and heatmaps of the same market.</div>}
          </div>
        )}
        {run && run.logs.length > 0 && (
          <div className="scroll mono" style={{ maxHeight: 90, flex: 'none', borderTop: '1px solid var(--line)', padding: '2px 6px', fontSize: 11 }}>
            {run.logs
              .slice(-100)
              .reverse()
              .map((l, i) => (
                <div key={i} className={l.text.startsWith('error') ? 'sell-t' : l.text.startsWith('SIM') ? 'warn-t' : ''}>
                  <span className="dim">{fmtTime(l.t)}</span> {l.text}
                </div>
              ))}
          </div>
        )}
      </div>
    </>
  );
}
