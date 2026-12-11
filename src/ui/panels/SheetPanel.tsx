/** SHEET — spreadsheet with live market functions (Bloomberg Excel link / Sierra spreadsheet, functional equivalent). */
import { Download } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useSetting, useVersion } from '../hooks';
import { FUNCTIONS, GRID, SheetError, LOADING, addr, colName, compute, formulaError, parseAddr, parseTsv, shiftFormula, show, type Cells, type Scalar } from '../../quant/sheet';
import { MARKET, marketSource, sheetData } from '../sheetData';
import { download, tableCsv } from '../grab';
import { Badge, useToasts, Tools } from '../components/common';

type Pos = { c: number; r: number };
type Sheet = { cells: Cells; fmt: Record<string, string>; w: Record<number, number> };
const EMPTY: Sheet = { cells: {}, fmt: {}, w: {} };
const DEF_W = 84;

const line = (r: number, v: string[]): Cells => Object.fromEntries(v.map((x, c) => [addr(c, r), x]).filter((x) => x[1] !== ''));
const column = (from: number, n: number, c: number, f: string, out: Record<string, string>) => {
  for (let i = 0; i < n; i++) out[addr(c, from + i)] = f;
};
const TEMPLATES: Record<string, () => Sheet> = {
  'Market monitor': () => {
    const s: Sheet = { cells: line(0, ['Market', 'Last', '24 h', 'Volume $', 'Funding', 'OI $', 'RSI 1h', '30d vol']), fmt: {}, w: {} };
    ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE'].forEach((m, i) => {
      const r = i + 2;
      Object.assign(s.cells, line(i + 1, [m, `=BDP(A${r},"last")`, `=BDP(A${r},"chg")`, `=BDP(A${r},"volume")`, `=BDP(A${r},"funding")`, `=BDP(A${r},"oiusd")`, `=VFL(A${r},"rsi(close,14)","1h")`, `=BDP(A${r},"vol30")`]));
    });
    for (const [c, f] of [[2, '%'], [3, 'k'], [4, '%4'], [5, 'k'], [6, '1'], [7, '%']] as [number, string][]) column(1, 6, c, f, s.fmt);
    Object.assign(s.cells, line(8, ['All', '', '=AVERAGE(C2:C7)', '=SUM(D2:D7)', '=AVERAGE(E2:E7)', '=SUM(F2:F7)']));
    Object.assign(s.fmt, { C9: '%', D9: 'k', E9: '%4', F9: 'k' });
    return s;
  },
  'Beta and correlation': () => {
    const s: Sheet = {
      cells: { ...line(0, ['Time', 'BTC', 'ETH', 'BTC return', 'ETH return', '', 'Beta', '=SLOPE(E2:E60,D2:D60)']), A2: '=BDH("BTC","close","1d",60)', C2: '=HIST("ETH","close","1d",60)', D2: '=RETURNS(B2:B61)', E2: '=RETURNS(C2:C61)', G2: 'Correlation', H2: '=CORREL(D2:D60,E2:E60)', G3: 'BTC volatility', H3: '=STDEV(D2:D60)*SQRT(365)', G4: 'ETH volatility', H4: '=STDEV(E2:E60)*SQRT(365)' },
      fmt: { H1: '2', H2: '2', H3: '%', H4: '%' },
      w: { 0: 118, 6: 106 },
    };
    column(1, 60, 0, 'date', s.fmt);
    column(1, 60, 3, '%', s.fmt);
    column(1, 60, 4, '%', s.fmt);
    return s;
  },
  'Position size': () => ({
    cells: { A1: 'Market', B1: 'BTC', A2: 'Account (SIM)', B2: '=EQUITY()', A3: 'Risk', B3: '0.5%', A4: 'Entry', B4: '=BDP(B1,"last")', A5: 'ATR (4h)', B5: '=VFL(B1,"atr(14)","4h")', A6: 'Stop, in ATR', B6: '1.5', A7: 'Stop price', B7: '=B4-B5*B6', A8: 'Size', B8: '=B2*B3/(B4-B7)', A9: 'Value', B9: '=B8*B4', A10: 'Times the account', B10: '=B9/B2' },
    fmt: { B2: '2', B3: '%', B4: '2', B5: '2', B7: '2', B8: '4', B9: '2', B10: '2' },
    w: { 0: 120 },
  }),
};

const ERR: Record<string, string> = {
  '#DIV/0!': 'division by zero, or no numbers to work with',
  '#VALUE!': 'text where a number is needed',
  '#NAME?': 'unknown function',
  '#ARGS!': 'wrong number of arguments',
  '#CYCLE!': 'this cell depends on itself',
  '#SPILL!': 'the cells this formula needs are not empty',
  '#REF!': 'points outside the sheet or the range',
  '#N/A': 'not available',
  '#NUM!': 'no such number',
  '#SYMBOL!': 'unknown market',
  '#FIELD!': 'unknown field',
  '#INTERVAL!': 'unknown interval: 1m, 5m, 15m, 1h, 4h, 1d, 1w …',
  '#FORMULA!': 'the study formula cannot be read',
  '#CLOSED!': 'needs a panel showing this market',
};

const Cell = memo(function Cell({ a, v, fmt, w, cls, raw }: { a: string; v: Scalar; fmt?: string; w: number; cls: string; raw?: string }) {
  const bad = v instanceof SheetError;
  return (
    <div data-a={a} role="gridcell" className={'sheet-c' + cls + (typeof v === 'number' ? ' n' : '') + (bad ? (v === LOADING ? ' dim' : ' warn-t') : '')} style={{ width: w }} title={bad && v !== LOADING ? formulaError(raw ?? '') || ERR[v.code] : undefined}>
      {show(v, fmt)}
    </div>
  );
});

export default function SheetPanel({ p, update }: PanelProps) {
  const [saved, setSaved] = useSetting<Sheet>(p.settings, update, 'sheet', EMPTY);
  const sh = useMemo<Sheet>(() => ({ ...EMPTY, ...saved }), [saved]);
  const [cur, setCur] = useState<Pos>({ c: 0, r: 0 });
  const [end, setEnd] = useState<Pos>({ c: 0, r: 0 });
  const [edit, setEdit] = useState<string | null>(null);
  const [inCell, setInCell] = useState(false);
  const [help, setHelp] = useState(false);
  const undo = useRef<Sheet[]>([]);
  const redo = useRef<Sheet[]>([]);
  const drag = useRef(false);
  const clip = useRef<{ text: string; from: Pos; cells: string[][] } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  useVersion(() => sheetData.version, 400);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const res = useMemo(() => compute(sh.cells, marketSource, GRID.rows, GRID.cols), [sh, tick, sheetData.version]);

  const put = (s: Sheet) => {
    undo.current.push(sh);
    if (undo.current.length > 100) undo.current.shift();
    redo.current = [];
    setSaved(s);
  };
  const setCells = (ch: Cells, fmt = sh.fmt) => {
    const cells = { ...sh.cells, ...ch };
    for (const k of Object.keys(ch)) if (ch[k] === '') delete cells[k];
    put({ ...sh, cells, fmt });
  };
  const at = (q: Pos): Pos => ({ c: Math.max(0, Math.min(GRID.cols - 1, q.c)), r: Math.max(0, Math.min(GRID.rows - 1, q.r)) });
  const go = (q: Pos, extend = false) => {
    const n = at(q);
    if (!extend) setCur(n);
    setEnd(n);
    grid.current?.querySelector(`[data-a="${addr(n.c, n.r)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const sel = { c0: Math.min(cur.c, end.c), c1: Math.max(cur.c, end.c), r0: Math.min(cur.r, end.r), r1: Math.max(cur.r, end.r) };
  const each = (f: (a: string, c: number, r: number) => void) => {
    for (let r = sel.r0; r <= sel.r1; r++) for (let c = sel.c0; c <= sel.c1; c++) f(addr(c, r), c, r);
  };
  const a = addr(cur.c, cur.r);
  const raw = sh.cells[a] ?? '';
  /** end editing; `save` writes the text into the cell */
  const stop = (save: boolean) => {
    if (save && edit !== null && edit !== raw) setCells({ [a]: edit });
    setEdit(null);
    setInCell(false);
  };
  const commit = (dc: number, dr: number) => {
    stop(true);
    go({ c: cur.c + dc, r: cur.r + dr });
    grid.current?.focus({ preventScroll: true });
  };
  const step = (from: Sheet[], to: Sheet[]) => {
    const s = from.pop();
    if (!s) return;
    to.push(sh);
    setSaved(s);
  };
  const copy = () => {
    const lines: string[] = [],
      cells: string[][] = [];
    for (let r = sel.r0; r <= sel.r1; r++) {
      const v: string[] = [],
        f: string[] = [];
      for (let c = sel.c0; c <= sel.c1; c++) {
        const k = addr(c, r);
        const x = res.values.get(k) ?? null;
        v.push(typeof x === 'number' ? String(x) : show(x));
        f.push(sh.cells[k] ?? '');
      }
      lines.push(v.join('\t'));
      cells.push(f);
    }
    clip.current = { text: lines.join('\n'), from: { c: sel.c0, r: sel.r0 }, cells };
    return clip.current.text;
  };
  const paste = (text: string) => {
    // text we copied ourselves pastes as formulas, with their references moved
    const own = clip.current?.text === text.replace(/\r/g, '') ? clip.current : null;
    const src = own ? own.cells : parseTsv(text);
    const one = src.length === 1 && src[0].length === 1;
    const rows = one ? sel.r1 - sel.r0 + 1 : src.length,
      cols = one ? sel.c1 - sel.c0 + 1 : src.reduce((m, x) => Math.max(m, x.length), 0);
    const ch: Cells = {};
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const tc = sel.c0 + c,
          tr = sel.r0 + r;
        const x = one ? src[0][0] : src[r][c];
        if (x === undefined || tc >= GRID.cols || tr >= GRID.rows) continue;
        ch[addr(tc, tr)] = own ? shiftFormula(x, tc - own.from.c - (one ? 0 : c), tr - own.from.r - (one ? 0 : r)) : x;
      }
    setCells(ch);
    if (!one) {
      setCur({ c: sel.c0, r: sel.r0 });
      setEnd(at({ c: sel.c0 + cols - 1, r: sel.r0 + rows - 1 }));
    }
  };
  const fill = (down: boolean) => {
    const ch: Cells = {},
      fmt = { ...sh.fmt };
    each((k, c, r) => {
      const s = down ? { c, r: sel.r0 } : { c: sel.c0, r };
      if (s.c === c && s.r === r) return;
      const o = addr(s.c, s.r);
      ch[k] = shiftFormula(sh.cells[o] ?? '', c - s.c, r - s.r);
      if (sh.fmt[o]) fmt[k] = sh.fmt[o];
      else delete fmt[k];
    });
    if (Object.keys(ch).length) setCells(ch, fmt);
  };
  const clear = () => {
    const ch: Cells = {};
    each((k) => (ch[k] = ''));
    setCells(ch);
  };
  const format = (f: string) => {
    const fmt = { ...sh.fmt };
    each((k) => {
      if (f) fmt[k] = f;
      else delete fmt[k];
    });
    put({ ...sh, fmt });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (edit !== null) return;
    const k = e.key,
      low = k.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const mv = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], PageUp: [0, -20], PageDown: [0, 20] } as Record<string, [number, number]>)[k];
    const base = e.shiftKey ? end : cur;
    if (mv && ctrl && k.startsWith('Arrow')) {
      // to the edge of the block of filled cells
      let { c, r } = base;
      const full = (x: number, y: number) => res.values.has(addr(x, y));
      const inside = full(c, r) && full(c + mv[0], r + mv[1]);
      for (;;) {
        const x = c + mv[0],
          y = r + mv[1];
        if (x < 0 || y < 0 || x >= GRID.cols || y >= GRID.rows || (inside && !full(x, y))) break;
        c = x;
        r = y;
        if (!inside && full(x, y)) break;
      }
      go({ c, r }, e.shiftKey);
    } else if (mv) go({ c: base.c + mv[0], r: base.r + mv[1] }, e.shiftKey);
    else if (k === 'Home') go({ c: 0, r: ctrl ? 0 : base.r }, e.shiftKey);
    else if (k === 'Tab') go({ c: cur.c + (e.shiftKey ? -1 : 1), r: cur.r });
    else if (k === 'Enter') go({ c: cur.c, r: cur.r + (e.shiftKey ? -1 : 1) });
    else if (k === 'Delete' || k === 'Backspace') clear();
    else if (k === 'F2') {
      setEdit(raw);
      setInCell(true);
    } else if (ctrl && (low === 'y' || (low === 'z' && e.shiftKey))) step(redo.current, undo.current);
    else if (ctrl && low === 'z') step(undo.current, redo.current);
    else if (ctrl && low === 'd') fill(true);
    else if (ctrl && low === 'r') fill(false);
    else if (ctrl && low === 'a') {
      setCur({ c: 0, r: 0 });
      setEnd({ c: GRID.cols - 1, r: GRID.rows - 1 });
    } else if (k.length === 1 && !ctrl && !e.altKey) {
      setEdit(k);
      setInCell(true);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const editKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const d = e.shiftKey ? -1 : 1;
      if (e.key === 'Enter') commit(0, d);
      else commit(d, 0);
    } else if (e.key === 'Escape') {
      stop(false);
      grid.current?.focus({ preventScroll: true });
    }
  };
  const posOf = (t: EventTarget): Pos | null => {
    const k = (t as HTMLElement).closest?.<HTMLElement>('[data-a]')?.dataset.a;
    return k ? parseAddr(k) : null;
  };
  const csv = () => {
    let R = 0,
      K = 0;
    for (const k of res.values.keys()) {
      const q = parseAddr(k);
      if (q) {
        R = Math.max(R, q.r);
        K = Math.max(K, q.c);
      }
    }
    const txt = (x: Scalar) => (typeof x === 'number' ? String(x) : show(x));
    download('veltrix-sheet.csv', new Blob([tableCsv(Array.from({ length: R + 1 }, (_, r) => Array.from({ length: K + 1 }, (_, c) => txt(res.values.get(addr(c, r)) ?? null))))], { type: 'text/csv' }));
  };
  const resize = (c: number, w0: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX,
      el = (e.target as HTMLElement).parentElement!;
    const w = (x: MouseEvent) => Math.max(30, Math.min(400, w0 + x.clientX - x0));
    const mv = (x: MouseEvent) => {
      el.style.width = `${w(x)}px`;
    };
    const up = (x: MouseEvent) => {
      window.removeEventListener('mousemove', mv);
      window.removeEventListener('mouseup', up);
      put({ ...sh, w: { ...sh.w, [c]: w(x) } });
    };
    window.addEventListener('mousemove', mv);
    window.addEventListener('mouseup', up);
  };

  // the selection at a glance
  let sN = 0,
    sSum = 0;
  each((k) => {
    const v = res.values.get(k);
    if (typeof v === 'number') {
      sN++;
      sSum += v;
    }
  });
  const problem = edit !== null ? (edit.length > 1 ? formulaError(edit) : '') : formulaError(raw);
  const from = res.spill.get(a);
  const W = (c: number) => sh.w[c] ?? DEF_W;
  const cols = Array.from({ length: GRID.cols }, (_, c) => c);
  const total = cols.reduce((s, c) => s + W(c), 44);

  return (
    <>
      <Tools>
        <select
          value=""
          aria-label="Template"
          onChange={(e) => {
            const t = TEMPLATES[e.target.value];
            if (!t) return;
            put(t());
            useToasts.getState().push('Template loaded. Ctrl+Z in the sheet brings back what was there.');
          }}
        >
          <option value="">template…</option>
          {Object.keys(TEMPLATES).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select value={sh.fmt[a] ?? ''} aria-label="Number format" onChange={(e) => format(e.target.value)}>
          <option value="">plain</option>
          <option value="0">0</option>
          <option value="1">0.0</option>
          <option value="2">0.00</option>
          <option value="4">0.0000</option>
          <option value="%">0.00%</option>
          <option value="%4">0.0000%</option>
          <option value="k">k / M / B</option>
          <option value="date">date</option>
        </select>
        <button className="ghost" onClick={() => fill(true)} title="Copy the top row of the selection into the rest (Ctrl+D)">
          fill down
        </button>
        <button className={help ? 'on' : 'ghost'} onClick={() => setHelp(!help)}>
          functions
        </button>
        <button className="ghost" onClick={csv}>
          <Download /> CSV
        </button>
        <Badge kind="delayed" title="24-hour figures are polled every 15 s, bars every minute. The last price is live for markets some panel is showing." />
        <span className="grow" />
        {sN > 1 && (
          <span className="dim mono">
            {sN} numbers · sum {show(sSum, Math.abs(sSum) > 1e5 ? 'k' : '')} · average {show(sSum / sN, Math.abs(sSum) > 1e5 ? 'k' : '')}
          </span>
        )}
      </Tools>
      <div className="ptools">
        <span className="mono" style={{ width: 40 }}>
          {a}
        </span>
        <input
          className="mono"
          style={{ flex: 1 }}
          aria-label="Formula"
          value={edit ?? raw}
          placeholder={from ? `filled by ${from}` : 'text, a number, or =BDP("BTC","last")'}
          onFocus={() => edit === null && setEdit(raw)}
          onChange={(e) => setEdit(e.target.value)}
          onKeyDown={editKey}
          onBlur={() => !inCell && stop(true)}
        />
        {problem && <span className="warn-t">{problem}</span>}
      </div>
      {help && (
        <div className="scroll" style={{ maxHeight: 190, flex: 'none', padding: '4px 8px', borderBottom: '1px solid var(--line)', fontSize: 11 }}>
          {MARKET.map((m) => (
            <div key={m.fn}>
              <span className="dim">{m.help}</span>
            </div>
          ))}
          <div style={{ marginTop: 4 }} className="dim mono">
            IF(test, a, b) · IFERROR(x, y) ·{' '}
            {Object.values(FUNCTIONS)
              .map((f) => f.help)
              .join(' · ')}
          </div>
        </div>
      )}
      <div
        ref={grid}
        className="grow scroll sheet"
        tabIndex={0}
        role="grid"
        aria-label="Spreadsheet"
        onKeyDown={onKey}
        onCopy={(e) => {
          if (edit !== null) return;
          e.clipboardData.setData('text/plain', copy());
          e.preventDefault();
        }}
        onCut={(e) => {
          if (edit !== null) return;
          e.clipboardData.setData('text/plain', copy());
          clear();
          e.preventDefault();
        }}
        onPaste={(e) => {
          if (edit !== null) return;
          paste(e.clipboardData.getData('text/plain'));
          e.preventDefault();
        }}
        onMouseDown={(e) => {
          const q = posOf(e.target);
          if (!q || e.button !== 0) return;
          drag.current = true;
          setEnd(q);
          if (!e.shiftKey) setCur(q);
        }}
        onMouseOver={(e) => {
          const q = drag.current && e.buttons & 1 ? posOf(e.target) : null;
          if (q) setEnd(q);
        }}
        onMouseUp={() => (drag.current = false)}
        onDoubleClick={(e) => {
          const q = posOf(e.target);
          if (!q) return;
          setEdit(sh.cells[addr(q.c, q.r)] ?? '');
          setInCell(true);
        }}
      >
        <div style={{ width: total }}>
          <div className="sheet-row sheet-head">
            <div className="sheet-corner" />
            {cols.map((c) => (
              <div
                key={c}
                className={'sheet-h' + (c >= sel.c0 && c <= sel.c1 ? ' on' : '')}
                style={{ width: W(c) }}
                onMouseDown={() => {
                  setCur({ c, r: 0 });
                  setEnd({ c, r: GRID.rows - 1 });
                }}
              >
                {colName(c)}
                <span className="sheet-grip" onMouseDown={resize(c, W(c))} />
              </div>
            ))}
          </div>
          {Array.from({ length: GRID.rows }, (_, r) => (
            <div key={r} className="sheet-row">
              <div
                className={'sheet-n' + (r >= sel.r0 && r <= sel.r1 ? ' on' : '')}
                onMouseDown={() => {
                  setCur({ c: 0, r });
                  setEnd({ c: GRID.cols - 1, r });
                }}
              >
                {r + 1}
              </div>
              {cols.map((c) => {
                const k = addr(c, r);
                const isCur = c === cur.c && r === cur.r;
                if (isCur && inCell && edit !== null) {
                  const w = Math.max(W(c), Math.min(420, edit.length * 7 + 18));
                  return <input key={c} className="sheet-edit mono" style={{ width: w, marginRight: W(c) - w }} autoFocus aria-label={k} value={edit} onChange={(e) => setEdit(e.target.value)} onKeyDown={editKey} onBlur={() => stop(true)} />;
                }
                const on = c >= sel.c0 && c <= sel.c1 && r >= sel.r0 && r <= sel.r1;
                return <Cell key={c} a={k} v={res.values.get(k) ?? null} fmt={sh.fmt[k]} w={W(c)} cls={(on ? ' on' : '') + (isCur ? ' cur' : '') + (res.spill.has(k) ? ' spill' : '')} raw={sh.cells[k]} />;
              })}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
