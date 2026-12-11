/** SCAN — MotiveWave-style market scanner: study conditions (VFL), harmonic patterns, Elliott counts over many markets. */
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useSetting } from '../hooks';
import { getTickers, rows } from './TerminalPanels';
import { INTERVALS, klines } from '../../data/binance';
import { scan, SCAN_PRESETS, type ScanHit, type ScanSpec } from '../../engines/scan';
import { HARMONICS } from '../../engines/patterns';
import { validate } from '../../engines/formula';
import { resolveSymbol } from '../../workspace/commands';
import { useWS } from '../../workspace/store';
import { notify } from '../../alerts/alerts';
import { every } from '../../core/clock';
import { fmtPx, fmtTime } from '../../core/format';
import { Badge, Check, Num, Seg, Tools } from '../components/common';

interface Found extends ScanHit {
  id: string;
  sym: string;
  tf: string;
  last: number;
}
type Kind = ScanSpec['kind'];

export default function ScanPanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [kind, setKind] = useSetting<Kind>(st, update, 'kind', 'study');
  const [conds, setConds] = useSetting<string[]>(st, update, 'conds', SCAN_PRESETS[0].conditions);
  const [mode, setMode] = useSetting<'all' | 'any'>(st, update, 'mode', 'all');
  const [lookback, setLookback] = useSetting(st, update, 'lookback', SCAN_PRESETS[0].lookback);
  const [closed, setClosed] = useSetting(st, update, 'closed', true);
  const [pct, setPct] = useSetting(st, update, 'pct', 2);
  const [tol, setTol] = useSetting(st, update, 'tol', 6);
  const [forming, setForming] = useSetting(st, update, 'forming', true);
  const [pattern, setPattern] = useSetting(st, update, 'pattern', '');
  const [waves, setWaves] = useSetting<number[]>(st, update, 'waves', [2, 4]);
  const [tfs, setTfs] = useSetting<string[]>(st, update, 'tfs', ['1h']);
  const [topN, setTopN] = useSetting(st, update, 'topN', 60);
  const [list, setList] = useSetting(st, update, 'list', '');
  const [autoMin, setAutoMin] = useSetting(st, update, 'autoMin', 0);
  const [alertNew, setAlertNew] = useSetting(st, update, 'alertNew', true);
  const [found, setFound] = useState<Found[]>([]);
  const [prog, setProg] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [info, setInfo] = useState('');
  const run = useRef<{ stop: boolean } | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const setLink = useWS((s) => s.setLink);
  const errs = kind === 'study' ? conds.map((c) => (c.trim() ? validate(c) : null)) : [];
  const bad = errs.some(Boolean) || (kind === 'study' && !conds.some((c) => c.trim())) || (kind === 'elliott' && !waves.length) || !tfs.length;

  const spec = (): ScanSpec =>
    kind === 'study'
      ? { kind, conditions: conds.filter((c) => c.trim()), mode, lookback }
      : kind === 'harmonic'
        ? { kind, pct, tol, forming, names: pattern ? [pattern] : undefined }
        : { kind, pct, waves };

  async function start() {
    if (bad) return;
    if (run.current) run.current.stop = true;
    const me = { stop: false };
    run.current = me;
    const sp = spec();
    const out: Found[] = [];
    let done = 0,
      failed = 0,
      why = '';
    setInfo('');
    try {
      let ids: string[];
      let unknown: string[] = [];
      if (list.trim()) {
        const toks = list.trim().split(/[\s,]+/);
        ids = toks.map((t) => resolveSymbol(t)).filter((x): x is string => !!x && x.startsWith('BINANCE'));
        unknown = toks.filter((t) => !resolveSymbol(t)?.startsWith('BINANCE'));
      } else {
        ids = rows(await getTickers(), 'perp')
          .sort((a, b) => b.volUsd - a.volUsd)
          .slice(0, topN)
          .map((r) => r.id);
      }
      ids = [...new Set(ids)];
      const jobs = ids.flatMap((id) => tfs.map((tf) => ({ id, tf })));
      const total = jobs.length;
      if (!me.stop) setProg({ done: 0, total, failed: 0 });
      const worker = async () => {
        for (let j = jobs.shift(); j && !me.stop; j = jobs.shift()) {
          try {
            const c = await klines(j.id, j.tf, 499);
            const bars = closed ? c.slice(0, -1) : c;
            const last = c[c.length - 1].c;
            for (const h of scan(bars, sp)) {
              if (sp.kind === 'elliott' && (h.dir > 0 ? last < h.level : last > h.level)) continue; // the running bar has broken the count
              out.push({ ...h, id: j.id, sym: j.id.split(':')[1], tf: j.tf, last });
            }
          } catch (e: any) {
            failed++;
            why = String(e?.message ?? e);
          }
          done++;
          if (!me.stop && (done % 5 === 0 || done === total)) {
            setProg({ done, total, failed });
            setFound([...out].sort((a, b) => b.score - a.score));
          }
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      if (me.stop) return;
      setFound([...out].sort((a, b) => b.score - a.score));
      setInfo(
        `${fmtTime(Date.now())}${failed ? ` · ${failed} could not be scanned (${why})` : ''}${unknown.length ? ` · not on Binance: ${unknown.join(', ')}` : ''}`,
      );
      // announce what the previous scan did not have (never on the first scan)
      const keyOf = (h: Found) => `${h.id}|${h.tf}|${h.text}`;
      if (seen.current && alertNew)
        for (const h of out.filter((x) => !seen.current!.has(keyOf(x))).slice(0, 5)) notify(h.id, `scan ${h.tf}: ${h.text}`, 740);
      seen.current = new Set(out.map(keyOf));
    } catch (e: any) {
      if (!me.stop) setInfo(`Scan failed: ${e?.message ?? e}`);
    } finally {
      if (run.current === me) {
        run.current = null;
        setProg(null);
      }
    }
  }
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (!autoMin) return;
    return every(() => void (!run.current && startRef.current()), Math.max(1, autoMin) * 60_000);
  }, [autoMin]);
  // a different question makes the previous answers meaningless for "new match" alerts
  const question = JSON.stringify([spec(), tfs, list, topN, closed]);
  useEffect(() => {
    seen.current = null;
  }, [question]);
  useEffect(
    () => () => {
      if (run.current) run.current.stop = true;
    },
    [],
  );

  return (
    <>
      <Tools>
        <Seg value={kind} options={['study', 'harmonic', 'elliott']} onChange={setKind} labels={{ study: 'Study conditions', harmonic: 'Harmonic', elliott: 'Elliott' }} />
        <Badge
          kind={kind === 'study' ? 'calculated' : 'estimated'}
          title={kind === 'study' ? undefined : "Pattern recognition is a heuristic: ratio tolerances and scores are Veltrix's own"}
        />
        <label title="Most-traded Binance USDT perpetuals by 24 h volume">
          top <Num value={topN} min={5} max={300} step={10} onChange={(v) => setTopN(Math.max(5, Math.min(300, Math.round(v))))} w={54} />
        </label>
        <input value={list} onChange={(e) => setList(e.target.value)} placeholder="or a list: BTC ETH SOL" style={{ width: 150 }} title="Scan only these markets" />
        <span className="sep" />
        {INTERVALS.map((i) => (
          <button
            key={i}
            className={tfs.includes(i) ? 'on' : 'ghost'}
            aria-pressed={tfs.includes(i)}
            onClick={() => setTfs(tfs.includes(i) ? tfs.filter((x) => x !== i) : [...tfs, i])}
          >
            {i}
          </button>
        ))}
      </Tools>
      <div className="ptools" style={{ alignItems: 'flex-start' }}>
        {kind === 'study' ? (
          <>
            <select
              value=""
              aria-label="Ready-made scans"
              onChange={(e) => {
                const s = SCAN_PRESETS[+e.target.value];
                if (s) update({ conds: s.conditions, lookback: s.lookback, mode: 'all' });
              }}
            >
              <option value="">ready-made scans…</option>
              {SCAN_PRESETS.map((s, i) => (
                <option key={s.name} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
            <div className="col" style={{ gap: 3 }}>
              {conds.map((c, i) => (
                <div className="row" key={i} style={{ gap: 4 }}>
                  <input
                    aria-label={`Condition ${i + 1}`}
                    value={c}
                    onChange={(e) => setConds(conds.map((x, k) => (k === i ? e.target.value : x)))}
                    style={{ width: 300, fontFamily: 'var(--mono)', borderColor: errs[i] ? 'var(--sell)' : undefined }}
                    title={errs[i] ?? 'VFL formula; true when not zero'}
                  />
                  {conds.length > 1 && (
                    <button className="ghost" aria-label="Remove condition" onClick={() => setConds(conds.filter((_, k) => k !== i))}>
                      <X />
                    </button>
                  )}
                  {errs[i] && (
                    <span className="err" style={{ fontSize: 11 }}>
                      {errs[i]}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <button className="ghost" onClick={() => setConds([...conds, ''])}>
              + condition
            </button>
            {conds.length > 1 && <Seg value={mode} options={['all', 'any']} onChange={setMode} labels={{ all: 'all', any: 'one or more' }} />}
            <label title="How many bars back a match may be (0 = the latest bar)">
              lookback <Num value={lookback} min={0} max={50} onChange={setLookback} w={46} />
            </label>
            <Check v={closed} set={setClosed} label="Closed bars" title="Ignore the bar that is still forming" />
          </>
        ) : (
          <>
            <label title="Reversal that defines a swing">
              swing % <Num value={pct} min={0.1} step={0.25} onChange={setPct} w={54} />
            </label>
            {kind === 'harmonic' ? (
              <>
                <select value={pattern} aria-label="Pattern" onChange={(e) => setPattern(e.target.value)}>
                  <option value="">all patterns</option>
                  {HARMONICS.map((h) => (
                    <option key={h.name}>{h.name}</option>
                  ))}
                </select>
                <label title="Allowed error of each ratio">
                  tolerance % <Num value={tol} min={1} max={20} onChange={setTol} w={46} />
                </label>
                <Check v={forming} set={setForming} label="Include forming" />
              </>
            ) : (
              [2, 3, 4, 5].map((w) => (
                <Check
                  key={w}
                  v={waves.includes(w)}
                  set={(on) => setWaves(on ? [...waves, w] : waves.filter((x) => x !== w))}
                  label={`wave ${w}`}
                  title={`The latest swing ends wave ${w}`}
                />
              ))
            )}
            <Check v={closed} set={setClosed} label="Closed bars" />
          </>
        )}
        <span className="grow" />
        <label title="Repeat the scan automatically (0 = off)">
          every <Num value={autoMin} min={0} max={240} onChange={setAutoMin} w={46} /> min
        </label>
        {autoMin > 0 && <Check v={alertNew} set={setAlertNew} label="Alert new" />}
        {prog ? (
          <button
            onClick={() => {
              if (run.current) run.current.stop = true;
              run.current = null;
              setProg(null);
            }}
          >
            Stop ({prog.done}/{prog.total})
          </button>
        ) : (
          <button className="on" disabled={bad} onClick={() => void start()}>
            Scan
          </button>
        )}
      </div>
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Market</th>
              <th>Bar</th>
              <th style={{ textAlign: 'left' }}>Match</th>
              <th>Score</th>
              <th title="Bars since the match">Bars ago</th>
              <th>Last</th>
              <th title="Harmonic: middle of the reversal zone. Elliott: price that breaks the count">Level</th>
            </tr>
          </thead>
          <tbody>
            {found.map((h, i) => (
              <tr key={i} style={{ cursor: 'pointer' }} title="Show on link group 1" onClick={() => setLink(1, h.id)}>
                <td style={{ color: 'var(--tx)' }}>{h.sym}</td>
                <td>{h.tf}</td>
                <td style={{ textAlign: 'left' }} className={h.dir > 0 ? 'buy-t' : h.dir < 0 ? 'sell-t' : ''}>
                  {h.text}
                </td>
                <td>{h.rating}</td>
                <td>{h.barsBack}</td>
                <td>{fmtPx(h.last)}</td>
                <td>{isFinite(h.level) ? fmtPx(h.level) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!found.length && !prog && <div className="pad dim">{info ? 'No market matches.' : 'Choose conditions and press Scan.'}</div>}
        {info && (
          <div className="pad dim" style={{ fontSize: 11 }}>
            {found.length} matches · {info}
          </div>
        )}
      </div>
    </>
  );
}
