/** Exit strategies of the simulated account: edit, switch on for new entries, attach to the position. */
import { X } from 'lucide-react';
import { useState } from 'react';
import type { MarketSession } from '../../data/session';
import { paper } from '../../paper/instance';
import { DEFAULT_EXITS, exitLegs, riskQty, type ExitStep, type ExitStrategy } from '../../paper/exits';
import { fmtPrice, fmtUsd } from '../../core/format';
import { Check, Num, Seg, useToasts } from '../components/common';

export function ExitEditor({ s }: { s: MarketSession | null }) {
  const list = paper.strategies;
  const [name, setName] = useState(paper.exitOn || list[0]?.name || '');
  const x = list.find((k) => k.name === name) ?? list[0];
  const commit = () => paper.configChanged();
  const set = (ch: Partial<ExitStrategy>) => {
    if (!x) return;
    if (ch.name !== undefined) {
      // names identify strategies: keep them distinct
      const taken = list.some((k) => k !== x && k.name === ch.name);
      if (!ch.name || taken) return;
      if (paper.exitOn === x.name) paper.exitOn = ch.name;
      setName(ch.name);
    }
    Object.assign(x, ch);
    commit();
  };
  const setStep = (i: number, ch: Partial<ExitStep>) => set({ steps: x.steps.map((k, j) => (j === i ? { ...k, ...ch } : k)) });
  const copy = () => {
    let n = 2;
    const base = x ? x.name.replace(/ \d+$/, '') : 'Exits';
    while (list.some((k) => k.name === `${base} ${n}`)) n++;
    list.push({ ...structuredClone(x ?? DEFAULT_EXITS[0]), name: `${base} ${n}` });
    setName(`${base} ${n}`);
    commit();
  };
  const remove = () => {
    paper.strategies = list.filter((k) => k !== x);
    if (paper.exitOn === x?.name) paper.exitOn = '';
    setName(paper.strategies[0]?.name ?? '');
    commit();
  };
  if (!x)
    return (
      <div className="pad">
        No exit strategies. <button onClick={() => ((paper.strategies = structuredClone(DEFAULT_EXITS)), setName('Bracket 1'), commit())}>Restore the standard ones</button>
      </div>
    );
  const unit = x.unit === 'ticks' ? 'ticks' : '%';
  const st = x.unit === 'ticks' ? 1 : 0.05;
  const sum = x.steps.reduce((a, k) => a + k.pct, 0);
  const ref = s ? paper.last(s.id) : NaN;
  const legs = s && isFinite(ref) ? exitLegs(x, 'buy', ref, s.inst.tickSize) : [];
  const rq = s && isFinite(ref) ? riskQty(x, paper.equity(), 'buy', ref, s.inst.tickSize, s.inst.lotSize) : NaN;
  return (
    <div className="pad col" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select aria-label="Exit strategy" value={x.name} onChange={(e) => setName(e.target.value)}>
          {list.map((k) => (
            <option key={k.name}>{k.name}</option>
          ))}
        </select>
        <NameInput key={x.name} value={x.name} onSave={(n) => set({ name: n })} />
        <button onClick={copy}>Copy</button>
        <button onClick={remove}>Delete</button>
        <span className="sep" />
        <Check v={paper.exitOn === x.name} set={(b) => ((paper.exitOn = b ? x.name : ''), commit())} label="Add to new entries" title="Every entry from the order ticket, ladder, chart or heatmap gets these stops and targets" />
        {(['entry', 'last'] as const).map((from) => (
          <button key={from} title="Add these stops and targets to the position held now" onClick={() => s && !paper.attach(s.id, x, from, s.inst.tickSize, s.now()) && useToasts.getState().push('No position', 'var(--sell)')}>
            Attach from {from === 'entry' ? 'entry price' : 'last price'}
          </button>
        ))}
      </div>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <Seg value={x.unit} options={['percent', 'ticks']} onChange={(u) => set({ unit: u })} labels={{ percent: 'Distances in %', ticks: 'in ticks' }} label="Unit" />
        <label title="Size of the entry, from what may be lost if every stop is hit">
          size by risk{' '}
          <select value={x.risk.kind} onChange={(e) => set({ risk: { ...x.risk, kind: e.target.value as ExitStrategy['risk']['kind'] } })}>
            <option value="none">off (typed quantity)</option>
            <option value="percent">% of equity</option>
            <option value="amount">$</option>
          </select>
        </label>
        {x.risk.kind !== 'none' && <Num value={x.risk.value} min={0} step={x.risk.kind === 'percent' ? 0.1 : 10} w={64} onChange={(v) => set({ risk: { ...x.risk, value: v } })} />}
        {x.risk.kind !== 'none' && <span className="dim">{isFinite(rq) ? `${rq} ${s?.inst.base} now` : 'every step needs a stop'}</span>}
      </div>
      <table className="t" style={{ width: 'auto' }}>
        <thead>
          <tr>
            <th>Step</th>
            <th>Share %</th>
            <th>Stop {unit}</th>
            <th>Stop type</th>
            <th>Jump {unit}</th>
            <th>Trail after {unit}</th>
            <th>Target {unit}</th>
            <th>Target type</th>
            <th>For a buy now</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {x.steps.map((k, i) => {
            const l = legs[x.steps.filter((q, j) => j < i && q.pct > 0 && (q.stop > 0 || q.target > 0)).length];
            return (
              <tr key={i}>
                <td>{i + 1}</td>
                <td><Num value={k.pct} min={0} max={100} w={54} onChange={(v) => setStep(i, { pct: v })} /></td>
                <td><Num value={k.stop} min={0} step={st} w={60} onChange={(v) => setStep(i, { stop: v })} /></td>
                <td>
                  <select value={k.stopType} onChange={(e) => setStep(i, { stopType: e.target.value as ExitStep['stopType'] })}>
                    <option value="stop">fixed</option>
                    <option value="trail">trailing</option>
                    <option value="step">trailing in jumps</option>
                  </select>
                </td>
                <td>{k.stopType === 'step' && <Num value={k.step ?? k.stop} min={0} step={st} w={60} onChange={(v) => setStep(i, { step: v })} />}</td>
                <td>{k.stopType !== 'stop' && <Num value={k.trailAfter ?? 0} min={0} step={st} w={60} onChange={(v) => setStep(i, { trailAfter: v })} />}</td>
                <td><Num value={k.target} min={0} step={st} w={60} onChange={(v) => setStep(i, { target: v })} /></td>
                <td>
                  <select value={k.targetType} onChange={(e) => setStep(i, { targetType: e.target.value as ExitStep['targetType'] })}>
                    <option value="limit">limit</option>
                    <option value="mit">market if touched</option>
                  </select>
                </td>
                <td className="dim mono">{s && l && k.pct > 0 && (k.stop > 0 || k.target > 0) ? `${l.stop !== undefined ? fmtPrice(l.stop, s.inst.tickSize) : '—'} / ${l.target !== undefined ? fmtPrice(l.target, s.inst.tickSize) : '—'}` : ''}</td>
                <td>{x.steps.length > 1 && <button className="ghost" aria-label={`Remove step ${i + 1}`} onClick={() => set({ steps: x.steps.filter((_, j) => j !== i) })}><X /></button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <button disabled={x.steps.length >= 8} onClick={() => set({ steps: [...x.steps, { ...x.steps[x.steps.length - 1], pct: Math.max(0, 100 - sum) }] })}>+ step</button>
        {Math.abs(sum - 100) > 0.01 && <span className="warn-t">{sum > 100 ? `Shares add up to ${sum} %: scaled down to 100 %` : `${100 - sum} % of the position gets no exits`}</span>}
        <label title="Stops go to the entry price once price has moved this far in favour (0 = off)">
          breakeven after <Num value={x.breakeven} min={0} step={st} w={60} onChange={(v) => set({ breakeven: v })} /> {unit}
        </label>
        <Check v={x.breakevenOnTarget} set={(b) => set({ breakevenOnTarget: b })} label="Breakeven when a target fills" />
        <label title="How far beyond the entry price the breakeven stop goes, for example to cover fees">
          plus <Num value={x.breakevenPlus} step={st} w={56} onChange={(v) => set({ breakevenPlus: v })} /> {unit}
        </label>
        {x.risk.kind === 'amount' && <span className="dim">risk {fmtUsd(x.risk.value)} a trade, before fees and slippage</span>}
      </div>
    </div>
  );
}

function NameInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return <input aria-label="Strategy name" value={v} maxLength={40} style={{ width: 120 }} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== value && onSave(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />;
}
