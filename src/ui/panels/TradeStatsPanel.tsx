/**
 * TSTAT — Bookmap-style Trading Statistics for the SIMULATED account: flat-to-flat positions,
 * global P&L / win-loss-scratch counts, per-position MAE/MFE and post-trade MAE/MFE.
 */
import { useMemo } from 'react';
import type { PanelProps } from './registry';
import { useSetting, useVersion } from '../hooks';
import { paper } from '../../paper/instance';
import { sessions } from '../../data/session';
import { positionStats, globalStats, type RangeFn } from '../../paper/tradeStats';
import { fmtDateTime } from '../../core/format';
import { Badge, Num } from '../components/common';

/** price range from the session's trade store (only trades loaded in this app session are known) */
const rangeFromSessions: RangeFn = (symbol, t0, t1) => {
  const s = sessions.get(symbol);
  // only answer when the loaded trades cover the whole interval — a partial range would understate MAE/MFE
  if (!s || !s.store.length || t0 < s.store.firstTs()) return null;
  let hi = -Infinity,
    lo = Infinity,
    last = NaN;
  for (let k = s.store.lowerBound(t0); k < s.store.length; k++) {
    const i = s.store.idx(k);
    if (s.store.ts[i] > t1) break;
    const p = s.store.price[i];
    if (p > hi) hi = p;
    if (p < lo) lo = p;
    last = p;
  }
  return isFinite(hi) ? { hi, lo, last } : null;
};

const f2 = (v: number) => (isFinite(v) ? v.toFixed(2) : '—');
const dur = (ms: number) => (isFinite(ms) ? (ms >= 3_600_000 ? `${(ms / 3_600_000).toFixed(1)} h` : ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} m` : `${(ms / 1000).toFixed(0)} s`) : '—');

export default function TradeStatsPanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [postSec, setPostSec] = useSetting(st, update, 'postSec', 60);
  useVersion(() => paper.version + Math.floor(Date.now() / 5000), 1000); // re-render on new fills and every 5 s (open MAE/MFE)
  const tick = `${paper.version}:${Math.floor(Date.now() / 5000)}`;
  const { pos, g } = useMemo(() => {
    const pos = positionStats(paper.fills, rangeFromSessions, postSec * 1000);
    const cancelled = paper.orders.filter((o) => o.status === 'cancelled').length;
    return { pos, g: globalStats(pos, paper.fills, cancelled) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, postSec]);

  const csv = () => {
    const head = ['pid', 'symbol', 'side', 'entry', 'exit', 'avgEntry', 'avgExit', 'maxSize', 'fills', 'pnl', 'fees', 'mae', 'mfe', 'maePost', 'mfePost', 'ltpPost'];
    const rows = pos.map((x) => [x.pid, x.symbol, x.side > 0 ? 'long' : 'short', new Date(x.entryT).toISOString(), x.open ? '' : new Date(x.exitT).toISOString(), x.avgEntry, x.avgExit, x.maxSize, x.fills, x.pnl, x.fees, x.mae, x.mfe, x.maePost, x.mfePost, x.ltpPost].join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head.join(','), ...rows].join('\n')], { type: 'text/csv' }));
    a.download = 'veltrix-trading-statistics.csv';
    a.click();
  };

  return (
    <>
      <div className="ptools">
        <Badge kind="simulated" />
        <label title="Post-trade window: MAE/MFE are also measured over this long after each exit">
          post <Num value={postSec} min={1} max={86400} w={56} onChange={setPostSec} />s
        </label>
        <button onClick={csv} disabled={!pos.length} title="Export the position table as CSV">
          ⤓ CSV
        </button>
        <span className="dim">MAE/MFE show "—" unless the symbol's loaded trades cover the whole position</span>
      </div>
      <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 4 }}>
        {(
          [
            ['P&L (closed)', f2(g.pnl), g.pnl >= 0],
            ['Fees', f2(g.fees), false],
            ['Trades', String(g.trades), true],
            ['Win %', isFinite(g.winPct) ? `${(g.winPct * 100).toFixed(0)}%` : '—', g.winPct >= 0.5],
            ['Wins / losses', `${g.wins} / ${g.losses}`, g.wins >= g.losses],
            ['Scratches', String(g.scratches), true],
            ['Longs / shorts', `${g.buys} / ${g.sells}`, true],
            ['Orders cancelled', String(g.ordersCancelled), true],
          ] as [string, string, boolean][]
        ).map(([k, v, good]) => (
          <div key={k} className="card">
            <div className="gauge-label">{k}</div>
            <div className={'mono ' + (good ? 'pos' : 'neg')}>{v}</div>
          </div>
        ))}
      </div>
      <div className="grow scroll">
        <table className="t">
          <caption style={{ textAlign: 'left', fontSize: 10.5, color: 'var(--tx3)', padding: '2px 4px' }}>Positions from flat to flat (simulated fills), newest first</caption>
          <thead>
            <tr>
              {['PID', 'Symbol', 'Side', 'Entry', 'Held', 'Avg in', 'Avg out', 'Max size', 'Fills', 'P&L', 'MAE', 'MFE', `MAE +${postSec}s`, `MFE +${postSec}s`, `LTP +${postSec}s`].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...pos].reverse().map((x) => (
              <tr key={x.pid}>
                <th scope="row">{x.pid}</th>
                <td>{x.symbol.split(':')[1] ?? x.symbol}</td>
                <td className={x.side > 0 ? 'pos' : 'neg'}>{x.side > 0 ? 'long' : 'short'}</td>
                <td>{fmtDateTime(x.entryT)}</td>
                <td>{x.open ? 'open' : dur(x.exitT - x.entryT)}</td>
                <td>{f2(x.avgEntry)}</td>
                <td>{f2(x.avgExit)}</td>
                <td>{+x.maxSize.toFixed(6)}</td>
                <td>{x.fills}</td>
                <td className={x.pnl >= 0 ? 'pos' : 'neg'}>{f2(x.pnl)}</td>
                <td className="neg">{f2(x.mae)}</td>
                <td className="pos">{f2(x.mfe)}</td>
                <td>{f2(x.maePost)}</td>
                <td>{f2(x.mfePost)}</td>
                <td>{f2(x.ltpPost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pos.length && <div className="empty">No simulated fills yet — trade from the DOM, Paper or chart panels.</div>}
      </div>
    </>
  );
}
