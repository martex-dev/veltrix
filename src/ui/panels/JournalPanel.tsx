/** JRNL — trade journal, dashboard, playbook, calendar and what-if rules (Jigsaw Journalytix functional equivalent). */
import { Download, X, Pencil } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSetting, useVersion } from '../hooks';
import { C, clear, xyChart } from '../canvas/draw';
import { journal, journalStatus } from '../../paper/journalInstance';
import { DIMS, NO_RULES, dayKey, filterTrades, groupBy, journalStats, parseFills, tagsOf, whatIf, type Dim, type Filters, type JTrade, type Rules } from '../../paper/journal';
import { fmtDateTime, fmtDuration, fmtPct, fmtPx, fmtUsd } from '../../core/format';
import { download, tableCsv } from '../grab';
import { JournalDay } from './JournalDay';
import { Badge, Num, Seg, useToasts, Tools } from '../components/common';

type View = 'day' | 'dash' | 'trades' | 'cal' | 'book' | 'rules';
const cls = (v: number) => (v > 0 ? 'buy-t' : v < 0 ? 'sell-t' : 'dim');
const usd = (v: number) => (Number.isFinite(v) ? (v > 0 ? '+' : '') + fmtUsd(v) : '—');
const DIM_LABEL: Record<Dim, string> = { symbol: 'Market', side: 'Side', result: 'Result', weekday: 'Weekday', hour: 'Hour of entry', held: 'Time held', tag: 'Tag', setup: 'Setup', source: 'Source', day: 'Day' };
const SUGGEST = ['followed-plan', 'no-plan', 'fomo', 'revenge', 'hesitation', 'good-read', 'poor-execution'];

export default function JournalPanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [view, setView] = useSetting<View>(st, update, 'view', 'dash');
  const [filters, setFilters] = useSetting<Filters>(st, update, 'filters', {});
  const [rules, setRules] = useSetting<Rules>(st, update, 'rules', NO_RULES);
  const [dims, setDims] = useSetting<Dim[]>(st, update, 'dims', ['symbol', 'side', 'tag', 'hour']);
  const [sel, setSel] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useVersion(() => journal.version, 500);
  const v = journal.version;
  const all = journal.trades;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const trades = useMemo(() => filterTrades(all, filters), [v, filters]);
  const active = (Object.entries(filters) as [Dim, string[]][]).filter(([, x]) => x?.length);
  const toggle = (d: Dim, k: string) => {
    const cur = filters[d] ?? [];
    setFilters({ ...filters, [d]: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] });
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const toast = useToasts.getState().push;
    try {
      const { fills, bad } = parseFills(await f.text());
      const n = journal.addFills(fills, 'import');
      toast(`${fills.length} fills read, ${n} closed trades added${bad ? `, ${bad} rows could not be read` : ''}`);
    } catch (e: any) {
      toast(`Import failed: ${e?.message ?? e}`, 'var(--sell)');
    }
    if (file.current) file.current.value = '';
  };
  const exportCsv = () =>
    download(
      'veltrix-journal.csv',
      new Blob(
        [
          tableCsv([
            ['source', 'symbol', 'side', 'entry', 'exit', 'avg_entry', 'avg_exit', 'size', 'pnl', 'fees', 'mae', 'mfe', 'setup', 'note'],
            ...trades.map((x) => [x.source, x.symbol, x.side > 0 ? 'long' : 'short', new Date(x.entryT).toISOString(), new Date(x.exitT).toISOString(), x.avgEntry, x.avgExit, x.size, x.pnl, x.fees, x.mae ?? '', x.mfe ?? '', x.setup, x.note].map(String)),
          ]),
        ],
        { type: 'text/csv' },
      ),
    );
  const queue = journal.queue().length;

  return (
    <>
      <Tools>
        <Seg value={view} options={['day', 'dash', 'trades', 'cal', 'book', 'rules']} onChange={setView} labels={{ day: 'Today', dash: 'Dashboard', trades: queue ? `Trades (${queue} to write up)` : 'Trades', cal: 'Calendar', book: 'Playbook', rules: 'What if' }} />
        <Badge kind="simulated" title="Trades of the simulated account, plus any fills file you imported" />
        <span className="grow" />
        <button className="ghost" onClick={() => file.current?.click()} title="A trade-history CSV from an exchange or platform: columns for time, symbol, side, price, quantity and (optionally) fee. It stays on this computer.">
          Import fills…
        </button>
        <input ref={file} type="file" accept=".csv,text/csv,text/plain" style={{ display: 'none' }} aria-label="Fills file" onChange={(e) => void onFile(e.target.files?.[0])} />
        <button className="ghost" disabled={!trades.length} onClick={exportCsv}>
          <Download /> CSV
        </button>
      </Tools>
      {active.length > 0 && (
        <div className="ptools">
          <span className="dim">showing {trades.length} of {all.length}:</span>
          {active.flatMap(([d, ks]) =>
            ks.map((k) => (
              <button key={d + k} className="on" onClick={() => toggle(d, k)} title="Remove this filter">
                {DIM_LABEL[d]}: {k} <X />
              </button>
            )),
          )}
          <button className="ghost" onClick={() => setFilters({})}>
            clear
          </button>
        </div>
      )}
      {journalStatus.error && <div className="pad err">{journalStatus.error}</div>}
      {view === 'day' ? (
        <JournalDay write={() => setView('trades')} />
      ) : !all.length && view !== 'book' && view !== 'cal' ? (
        <div className="empty">No closed trades yet. Trades of the simulated account appear here when the position is flat again; you can also import a fills file.</div>
      ) : view === 'dash' ? (
        <Dashboard trades={trades} filters={filters} toggle={toggle} dims={dims} setDims={setDims} />
      ) : view === 'trades' ? (
        <Trades trades={trades} sel={sel} setSel={setSel} />
      ) : view === 'cal' ? (
        <Calendar trades={trades} onDay={(k) => (setFilters({ ...filters, day: [k] }), setView('trades'))} />
      ) : view === 'book' ? (
        <Playbook trades={trades} />
      ) : (
        <WhatIf trades={trades} rules={rules} setRules={setRules} />
      )}
    </>
  );
}

function EquityCanvas({ series, title }: { series: { ys: number[]; color: string; dash?: number[] }[]; title: string }) {
  const canvas = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = canvas.get();
      if (!ci) return;
      clear(ci.ctx, ci.w, ci.h);
      xyChart(ci.ctx, { x: 4, y: 4, w: ci.w - 8, h: ci.h - 8 }, series.map((s) => ({ xs: s.ys.map((_, i) => i), width: 1.6, ...s })), { xFmt: (x) => `${Math.round(x)}`, yFmt: (y) => fmtUsd(y, 0), zeroLine: true, title });
    },
    () => false,
    4,
  );
  useEffect(() => poke(), [JSON.stringify(series), title, poke]);
  return (
    <div className="canvas-host" style={{ flex: '0 0 30%', minHeight: 110 }}>
      <canvas ref={canvas.ref} role="img" aria-label={title} />
    </div>
  );
}
const cum = (t: JTrade[]) => {
  let s = 0;
  return [0, ...[...t].sort((a, b) => a.exitT - b.exitT).map((x) => (s += x.pnl))];
};

function Dashboard({ trades, filters, toggle, dims, setDims }: { trades: JTrade[]; filters: Filters; toggle: (d: Dim, k: string) => void; dims: Dim[]; setDims: (d: Dim[]) => void }) {
  const s = useMemo(() => journalStats(trades), [trades]);
  const num = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : x === Infinity ? '∞' : '—');
  const cards: [string, string, string, string?][] = [
    ['Net P&L', usd(s.pnl), cls(s.pnl), 'After fees; funding payments are not included'],
    ['Trades', String(s.n), ''],
    ['Win rate', Number.isFinite(s.winPct) ? fmtPct(s.winPct, 0, false) : '—', ''],
    ['Profit factor', num(s.profitFactor), '', 'Gross profit ÷ gross loss'],
    ['Average trade', usd(s.expectancy), cls(s.expectancy), 'Expectancy per trade'],
    ['t-statistic', num(s.t, 1), '', 'Below about 2, the average result cannot be told from luck'],
    ['Average win', usd(s.avgWin), 'buy-t'],
    ['Average loss', usd(s.avgLoss), 'sell-t'],
    ['Payoff', num(s.payoff), '', 'Average win ÷ average loss'],
    ['Best / worst', `${usd(s.best)} / ${usd(s.worst)}`, ''],
    ['Max drawdown', fmtUsd(s.maxDd), 'sell-t', 'Largest fall of the cumulative result, closed trades'],
    ['Longest streaks', `${s.streakW} W / ${s.streakL} L`, ''],
    ['Held (win / loss)', `${Number.isFinite(s.holdWin) ? fmtDuration(s.holdWin) : '—'} / ${Number.isFinite(s.holdLoss) ? fmtDuration(s.holdLoss) : '—'}`, ''],
    ['Fees', fmtUsd(s.fees), ''],
  ];
  return (
    <div className="grow scroll" style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))', gap: 4 }}>
        {cards.map(([k, val, c, t]) => (
          <div key={k} className="card" title={t}>
            <div className="gauge-label">{k}</div>
            <div className={'mono ' + c}>{val}</div>
          </div>
        ))}
      </div>
      <EquityCanvas series={[{ ys: cum(trades), color: C.acc }]} title={`Cumulative result over ${trades.length} trades`} />
      <div className="ptools">
        <span className="dim">break down by</span>
        {(Object.keys(DIMS) as Dim[]).map((d) => (
          <button key={d} className={dims.includes(d) ? 'on' : 'ghost'} aria-pressed={dims.includes(d)} onClick={() => setDims(dims.includes(d) ? dims.filter((x) => x !== d) : [...dims, d])}>
            {DIM_LABEL[d]}
          </button>
        ))}
        <span className="dim">· click a row to filter everything by it</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))', gap: 8, padding: 6 }}>
        {dims.map((d) => {
          const g = groupBy(trades, d);
          const max = Math.max(1e-9, ...g.map((x) => Math.abs(x.pnl)));
          return (
            <table className="t" key={d}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>{DIM_LABEL[d]}</th>
                  <th>n</th>
                  <th>Win</th>
                  <th>Average</th>
                  <th>P&L</th>
                </tr>
              </thead>
              <tbody>
                {g.map((x) => (
                  <tr key={x.key} style={{ cursor: 'pointer', background: filters[d]?.includes(x.key) ? 'var(--bg3, rgba(255,255,255,.06))' : undefined }} onClick={() => toggle(d, x.key)}>
                    <td style={{ textAlign: 'left', color: 'var(--tx)' }}>{x.key}</td>
                    <td>{x.n}</td>
                    <td>{fmtPct(x.winPct, 0, false)}</td>
                    <td className={cls(x.avg)}>{usd(x.avg)}</td>
                    <td className={cls(x.pnl)} style={{ backgroundImage: `linear-gradient(to left, ${x.pnl >= 0 ? 'rgba(60,185,142,.22)' : 'rgba(224,102,122,.22)'} ${(100 * Math.abs(x.pnl)) / max}%, transparent 0)` }}>
                      {usd(x.pnl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })}
      </div>
    </div>
  );
}

function Trades({ trades, sel, setSel }: { trades: JTrade[]; sel: string | null; setSel: (id: string | null) => void }) {
  const x = trades.find((t) => t.id === sel);
  const [queueOnly, setQueueOnly] = useState(false);
  const list = [...trades].reverse().filter((t) => !queueOnly || !t.note.trim() || t.id === sel);
  return (
    <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
      <div className="grow scroll">
        <div className="pad" style={{ paddingBottom: 2 }}>
          <button className={queueOnly ? 'on' : 'ghost'} onClick={() => setQueueOnly(!queueOnly)}>
            only trades without a note
          </button>
        </div>
        <table className="t">
          <thead>
            <tr>
              {['Closed', 'Market', 'Side', 'In', 'Out', 'Size', 'Held', 'P&L', 'MAE', 'MFE', 'Setup', 'Note'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 500).map((t) => (
              <tr key={t.id} style={{ cursor: 'pointer', background: t.id === sel ? 'var(--bg3, rgba(255,255,255,.06))' : undefined }} onClick={() => setSel(t.id === sel ? null : t.id)}>
                <td>{fmtDateTime(t.exitT)}</td>
                <td style={{ color: 'var(--tx)' }}>{t.symbol.split(':').pop()}</td>
                <td className={cls(t.side)}>{t.side > 0 ? 'long' : 'short'}</td>
                <td>{fmtPx(t.avgEntry)}</td>
                <td>{fmtPx(t.avgExit)}</td>
                <td>{+t.size.toPrecision(6)}</td>
                <td>{fmtDuration(t.exitT - t.entryT)}</td>
                <td className={cls(t.pnl)}>{usd(t.pnl)}</td>
                <td className="dim">{t.mae === null ? '—' : fmtPx(t.mae)}</td>
                <td className="dim">{t.mfe === null ? '—' : fmtPx(t.mfe)}</td>
                <td>{t.setup}</td>
                <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }} className={t.note ? '' : 'dim'}>
                  {t.note || 'write…'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length > 500 && <div className="pad dim">The newest 500 of {list.length}; filter to see others.</div>}
      </div>
      {x && <Entry key={x.id} x={x} onClose={() => setSel(null)} />}
    </div>
  );
}

function Entry({ x, onClose }: { x: JTrade; onClose: () => void }) {
  const [note, setNote] = useState(x.note);
  const latest = useRef(note);
  latest.current = note;
  // saved while typing pauses, and when the entry closes
  useEffect(() => {
    if (note === x.note) return;
    const t = setTimeout(() => journal.edit(x.id, { note }), 600);
    return () => clearTimeout(t);
  }, [note, x]);
  useEffect(
    () => () => {
      if (latest.current !== x.note) journal.edit(x.id, { note: latest.current });
    },
    [x],
  );
  const used = tagsOf(note);
  const known = [...new Set([...journal.trades.flatMap((t) => tagsOf(t.note)), ...SUGGEST])].filter((t) => !used.includes(t)).slice(0, 14);
  return (
    <div className="col" style={{ width: 290, flexShrink: 0, borderLeft: '1px solid var(--line)', padding: 8, gap: 6, overflow: 'auto' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>
          {x.symbol.split(':').pop()} {x.side > 0 ? 'long' : 'short'} <span className={cls(x.pnl)}>{usd(x.pnl)}</span>
        </b>
        <button className="ghost" aria-label="Close entry" onClick={onClose}>
          <X />
        </button>
      </div>
      <span className="dim">
        {fmtDateTime(x.entryT)} → {fmtDateTime(x.exitT)}
      </span>
      <select value={x.setup} aria-label="Setup" onChange={(e) => journal.edit(x.id, { setup: e.target.value })}>
        <option value="">no setup</option>
        {[...new Set([...journal.setups.map((s) => s.name), x.setup].filter(Boolean))].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={9} aria-label="Note" placeholder="Why this trade? What was the market doing, how did you feel, what would you do again? Words with # become tags." />
      <div className="row wrap" style={{ gap: 3 }}>
        {known.map((t) => (
          <button key={t} className="ghost" style={{ fontSize: 11 }} onClick={() => setNote((n) => (n ? n.replace(/\s*$/, ' ') : '') + '#' + t)}>
            #{t}
          </button>
        ))}
      </div>
      <button className="ghost sell-t" onClick={() => confirm('Remove this trade and its note from the journal?') && (journal.remove([x.id]), onClose())}>
        Remove from journal
      </button>
    </div>
  );
}

function Calendar({ trades, onDay }: { trades: JTrade[]; onDay: (k: string) => void }) {
  const [m, setM] = useState(() => new Date().getFullYear() * 12 + new Date().getMonth());
  const [day, setDay] = useState(dayKey(Date.now()));
  const y = Math.floor(m / 12),
    mo = m % 12;
  const by = new Map(groupBy(trades, 'day').map((g) => [g.key, g]));
  const first = (new Date(y, mo, 1).getDay() + 6) % 7;
  const n = new Date(y, mo + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((first + n) / 7) * 7 }, (_, i) => (i < first || i >= first + n ? null : dayKey(new Date(y, mo, i - first + 1, 12).getTime())));
  const month = [...by].filter(([k]) => k.startsWith(`${y}-${String(mo + 1).padStart(2, '0')}`)).map(([, g]) => g);
  const max = Math.max(1, ...month.map((g) => Math.abs(g.pnl)));
  const note = journal.days[day];
  return (
    <div className="grow scroll pad">
      <div className="row" style={{ gap: 8, marginBottom: 6 }}>
        <button className="ghost" aria-label="Previous month" onClick={() => setM(m - 1)}>
          ‹
        </button>
        <b>{new Date(y, mo, 1).toLocaleString([], { month: 'long', year: 'numeric' })}</b>
        <button className="ghost" aria-label="Next month" onClick={() => setM(m + 1)}>
          ›
        </button>
        <span className={'mono ' + cls(month.reduce((a, g) => a + g.pnl, 0))}>{usd(month.reduce((a, g) => a + g.pnl, 0))}</span>
        <span className="dim">
          {month.filter((g) => g.pnl > 0).length} days up, {month.filter((g) => g.pnl < 0).length} down
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3 }}>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} className="dim" style={{ textAlign: 'center' }}>
            {d}
          </div>
        ))}
        {cells.map((k, i) => {
          const g = k ? by.get(k) : undefined;
          return k ? (
            <div
              key={k}
              role="button"
              tabIndex={0}
              aria-label={`${k}${g ? `, ${g.n} trades, ${usd(g.pnl)}` : ''}`}
              onKeyDown={(e) => e.key === 'Enter' && setDay(k)}
              onClick={() => setDay(k)}
              onDoubleClick={() => g && onDay(k)}
              title={g ? 'Double-click: show this day’s trades' : undefined}
              style={{ minHeight: 46, padding: 4, borderRadius: 4, cursor: 'pointer', border: `1px solid ${k === day ? 'var(--acc)' : 'var(--line)'}`, background: g ? (g.pnl >= 0 ? `rgba(60,185,142,${0.08 + 0.4 * (g.pnl / max)})` : `rgba(224,102,122,${0.08 + 0.4 * (-g.pnl / max)})`) : undefined }}
            >
              <div className="dim" style={{ fontSize: 10 }}>
                {+k.slice(8)} {journal.days[k] ? <Pencil style={{ width: 10, height: 10, verticalAlign: -1 }} /> : ''}
              </div>
              {g && (
                <div className="mono" style={{ fontSize: 11 }}>
                  {usd(g.pnl)} <span className="dim">×{g.n}</span>
                </div>
              )}
            </div>
          ) : (
            <div key={i} />
          );
        })}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 10, alignItems: 'stretch' }} key={day}>
        {(['plan', 'review'] as const).map((k) => (
          <label key={k} className="col" style={{ flex: 1, gap: 3 }}>
            <span className="dim">
              {day}: {k === 'plan' ? 'plan before trading' : 'review afterwards'}
            </span>
            <textarea rows={4} defaultValue={note?.[k] ?? ''} onBlur={(e) => e.target.value !== (journal.days[day]?.[k] ?? '') && journal.setDay(day, { [k]: e.target.value })} />
          </label>
        ))}
      </div>
    </div>
  );
}

function Playbook({ trades }: { trades: JTrade[] }) {
  const [name, setName] = useState('');
  const setups = journal.setups;
  const add = () => {
    const n = name.trim();
    if (!n || setups.some((s) => s.name === n)) return;
    journal.setSetups([...setups, { name: n, rules: '' }]);
    setName('');
  };
  return (
    <div className="grow scroll pad col" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 6 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New setup, e.g. failed breakout" onKeyDown={(e) => e.key === 'Enter' && add()} style={{ width: 240 }} />
        <button onClick={add} disabled={!name.trim()}>
          Add setup
        </button>
        <span className="dim">Describe when you take it; pick it on each trade to see whether it pays.</span>
      </div>
      {setups.map((s) => {
        const st = journalStats(trades.filter((t) => t.setup === s.name));
        return (
          <div className="card col" key={s.name} style={{ gap: 4 }}>
            <div className="row" style={{ gap: 12 }}>
              <b>{s.name}</b>
              <span className="mono dim">
                {st.n} trades{st.n ? ` · ${fmtPct(st.winPct, 0, false)} won · average ${usd(st.expectancy)} · ` : ''}
                {st.n > 0 && <span className={cls(st.pnl)}>{usd(st.pnl)}</span>}
                {Number.isFinite(st.t) ? ` · t ${st.t.toFixed(1)}` : ''}
              </span>
              <span className="grow" />
              <button className="ghost" aria-label={`Delete ${s.name}`} onClick={() => confirm(`Delete the setup “${s.name}”? Trades keep its name.`) && journal.setSetups(setups.filter((x) => x !== s))}>
                <X />
              </button>
            </div>
            <textarea rows={3} defaultValue={s.rules} aria-label={`Rules of ${s.name}`} placeholder="Conditions, entry, stop, target, when not to take it" onBlur={(e) => e.target.value !== s.rules && journal.setSetups(journal.setups.map((x) => (x.name === s.name ? { ...x, rules: e.target.value } : x)))} />
          </div>
        );
      })}
    </div>
  );
}

const RULE_LABEL: [keyof Rules, string, string][] = [
  ['dayLoss', 'stop after losing (USD) in a day', 'Daily loss limit'],
  ['weekLoss', 'stop after losing (USD) in a week', 'Weekly loss limit'],
  ['oneLoss', 'stop after one loss of (USD)', 'One large loss ends the day'],
  ['dayTarget', 'stop after making (USD) in a day', 'Daily profit target'],
  ['losers', 'stop after this many losing trades in a day', ''],
  ['inRow', 'stop after this many losers in a row', ''],
  ['maxTrades', 'at most this many trades a day', ''],
];
function WhatIf({ trades, rules, setRules }: { trades: JTrade[]; rules: Rules; setRules: (r: Rules) => void }) {
  const { kept, dropped } = useMemo(() => whatIf(trades, { ...NO_RULES, ...rules }), [trades, rules]);
  const a = journalStats(trades),
    b = journalStats(kept);
  const ids = new Set(kept.map((x) => x.id));
  const row = (lab: string, f: (s: typeof a) => string) => (
    <tr>
      <td style={{ textAlign: 'left' }}>{lab}</td>
      <td>{f(a)}</td>
      <td style={{ color: 'var(--tx)' }}>{f(b)}</td>
    </tr>
  );
  return (
    <div className="grow scroll" style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="pad row wrap" style={{ gap: 12 }}>
        {RULE_LABEL.map(([k, l, t]) => (
          <label key={k} title={t || l} style={{ opacity: rules[k] ? 1 : 0.7 }}>
            {l} <Num value={rules[k] ?? 0} min={0} step={k === 'losers' || k === 'inRow' || k === 'maxTrades' ? 1 : 50} onChange={(v) => setRules({ ...NO_RULES, ...rules, [k]: Math.max(0, v) })} w={64} />
          </label>
        ))}
        <button className="ghost" onClick={() => setRules(NO_RULES)}>
          no rules
        </button>
      </div>
      <EquityCanvas
        series={[
          { ys: cum(trades), color: C.info, dash: [4, 4] },
          { ys: [0, ...[...trades].sort((x, y) => x.exitT - y.exitT).map(((s) => (x: JTrade) => (s += ids.has(x.id) ? x.pnl : 0))(0))], color: C.acc },
        ]}
        title="As traded (blue) and with the rules (green)"
      />
      <table className="t" style={{ maxWidth: 520 }}>
        <thead>
          <tr>
            <th />
            <th>As traded</th>
            <th>With the rules</th>
          </tr>
        </thead>
        <tbody>
          {row('Net P&L', (s) => usd(s.pnl))}
          {row('Trades', (s) => String(s.n))}
          {row('Win rate', (s) => (Number.isFinite(s.winPct) ? fmtPct(s.winPct, 0, false) : '—'))}
          {row('Average trade', (s) => usd(s.expectancy))}
          {row('Max drawdown', (s) => fmtUsd(s.maxDd))}
        </tbody>
      </table>
      <div className="pad dim" style={{ fontSize: 11 }}>
        {dropped.length} trades would not have been taken. A rule takes effect when a trade closes; trades already open run on. Rules tuned on one history usually look better than they are.
      </div>
    </div>
  );
}
