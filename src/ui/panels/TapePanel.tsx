import { useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useSession, useSetting, useVersion } from '../hooks';
import { fmtPrice, fmtTime, fmtUsd } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';
import type { Print } from '../../engines/tape';

export default function TapePanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [recon, setRecon] = useSetting(st, update, 'recon', true);
  const [minSz, setMinSz] = useSetting(st, update, 'minSz', 0);
  const [maxSz, setMaxSz] = useSetting(st, update, 'maxSz', 0);
  const [side, setSide] = useSetting<'all' | 'buy' | 'sell'>(st, update, 'side', 'all');
  const [block, setBlock] = useSetting(st, update, 'block', 0); // 0 = auto (99th pct)
  const [notional, setNotional] = useSetting(st, update, 'notional', false);
  const [paused, setPaused] = useState(false);
  const frozen = useRef<Print[] | null>(null);
  useVersion(() => (paused ? -1 : s?.version ?? 0), 150);
  if (!s) return <div className="empty">{err || 'Connecting…'}</div>;
  const tick = s.inst.tickSize;
  const multi = s.id.startsWith('AGG:');
  let src: Print[];
  if (recon || multi) src = s.tape.prints;
  else {
    src = [];
    const n = Math.min(4000, s.store.length);
    for (let k = s.store.length - n; k < s.store.length; k++) {
      const t = s.store.get(k);
      src.push({ ...t, fills: 1, pLo: t.price, pHi: t.price, levels: 1, notional: t.price * t.size });
    }
  }
  if (paused) src = frozen.current ?? src;
  else frozen.current = null;
  const blockTh = block > 0 ? block : s.tape.sizePercentile(0.99);
  const rows: Print[] = [];
  for (let i = src.length - 1; i >= 0 && rows.length < 400; i--) {
    const r = src[i];
    if (minSz && r.size < minSz) continue;
    if (maxSz && r.size > maxSz) continue;
    if (side !== 'all' && r.side !== side) continue;
    rows.push(r);
  }
  const pace = s.tape.pace(s.now(), 10_000, 10 * 60_000);
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={recon ? 'reconstructed' : s.kind === 'replay' ? 'replay' : 'live'} title={recon ? 'Prints merged by identical timestamp & aggressor (one taker order)' : 'Raw exchange prints'} />
        <Check v={recon} set={setRecon} label="reconstruct" title="Merge fills of one taker order (same ms & side) — Jigsaw Reconstructed Tape" />
        <Seg value={side} options={['all', 'buy', 'sell']} onChange={setSide} />
        <label title="Size filter">
          size <Num value={minSz} step={0.01} min={0} w={52} onChange={setMinSz} />–<Num value={maxSz} step={0.01} min={0} w={52} onChange={setMaxSz} />
        </label>
        <label title="Block-trade highlight (0 = auto 99th percentile)">
          block <Num value={block} step={0.1} min={0} w={52} onChange={setBlock} />
        </label>
        <Check v={notional} set={setNotional} label="$" title="Show notional" />
        <span className="grow" />
        <span className="mono dim" title="Pace of tape: trades/sec last 10s vs 10-minute distribution">
          {pace.rate.toFixed(1)}/s <span className={pace.pct > 0.8 ? 'warn-t' : ''}>p{Math.round(pace.pct * 100)}</span>
        </span>
        <span className={'mono ' + (pace.balance >= 0 ? 'buy-t' : 'sell-t')} title="Market balance (buy−sell)/(buy+sell) volume last 10s">
          {(pace.balance * 100).toFixed(0)}%
        </span>
        <button className={paused ? 'on' : ''} onClick={() => ((frozen.current = src.slice()), setPaused(!paused))}>
          {paused ? '▶' : '❚❚'}
        </button>
      </div>
      <div className="grow scroll" onMouseEnter={() => undefined}>
        <table className="t">
          <thead>
            <tr>
              <th>Time</th>
              <th>Price</th>
              <th>Size</th>
              {notional && <th>Notional</th>}
              <th>Side</th>
              {multi && <th>Venue</th>}
              {recon && <th title="fills merged">Fills</th>}
              {recon && <th title="price levels swept">Lvls</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const big = r.size >= blockTh;
              const col = r.side === 'buy' ? 'var(--buy)' : 'var(--sell)';
              return (
                <tr key={i} style={{ background: big ? (r.side === 'buy' ? 'rgba(47,214,160,0.16)' : 'rgba(255,84,112,0.16)') : undefined, fontWeight: big ? 600 : 400 }}>
                  <td className="dim">{fmtTime(r.ts, true)}</td>
                  <td style={{ color: col }}>{fmtPrice(r.price, recon && r.levels > 1 ? tick / 100 : tick)}</td>
                  <td style={{ color: col }}>{r.size < 1 ? r.size.toFixed(4) : r.size.toFixed(3)}</td>
                  {notional && <td>{fmtUsd(r.notional, 1)}</td>}
                  <td style={{ color: col }}>{r.side === 'buy' ? 'BUY' : 'SELL'}</td>
                  {multi && <td className="dim">{r.venue}</td>}
                  {recon && <td className="dim">{r.fills > 1 ? r.fills : ''}</td>}
                  {recon && <td style={{ color: r.levels >= 3 ? 'var(--acc2)' : undefined }}>{r.levels > 1 ? r.levels : ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
