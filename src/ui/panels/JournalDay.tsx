/** Journal › Today: the day's result, open positions and what their stops risk, releases and headlines. */
import { useEffect, useState } from 'react';
import { useAsync, useCanvas, useRaf, useVersion } from '../hooks';
import { paper, markOf } from '../../paper/instance';
import { dayOverview, stopRisk } from '../../paper/day';
import { ecoCalendar } from '../../data/markets';
import { fetchNews } from '../../data/news';
import { journal } from '../../paper/journalInstance';
import { fmtNum, fmtPx, fmtUsd } from '../../core/format';
import { xyChart, clear, C } from '../canvas/draw';

const cls = (v: number) => (v > 0 ? 'buy-t' : v < 0 ? 'sell-t' : 'dim');
const usd = (v: number) => (Number.isFinite(v) ? (v > 0 ? '+' : '') + fmtUsd(v) : '—');
const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const ago = (ms: number) => (ms < 3_600_000 ? `${Math.max(0, Math.round(ms / 60_000))} min` : `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min`);

export function JournalDay({ write }: { write: () => void }) {
  useVersion(() => paper.version, 500);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(t);
  }, []);
  const eco = useAsync(ecoCalendar, [], 3_600_000);
  const news = useAsync(() => fetchNews(), [], 180_000);
  const pos = [...paper.positions.values()].filter((p) => p.qty).map((p) => ({ p, mark: markOf(p.symbol), risk: stopRisk(p, paper.orders) }));
  const open = pos.reduce((a, x) => a + (Number.isFinite(x.mark) ? paper.unrealized(x.p.symbol, x.mark) : 0), 0);
  const d = dayOverview({ equity: paper.equity(), dayStartEquity: paper.dayStartEquity, maxDailyLoss: paper.cfg.limits.maxDailyLoss, curve: paper.equityCurve, fills: paper.fills, open }, now);
  const atStops = pos.reduce((a, x) => a + x.risk.atStop, 0);
  const naked = pos.filter((x) => x.risk.naked > 0).length;
  const queue = journal.queue().length;
  const events = (eco.data?.events ?? []).filter((e) => e.ts > now - 3_600_000 && e.ts < now + 86_400_000 && (e.impact === 'High' || (e.impact === 'Medium' && e.country === 'USD')));
  const heads = (news.data?.items ?? []).filter((x) => now - x.ts < 86_400_000).slice(0, 12);

  const cv = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = cv.get();
      if (!ci) return;
      clear(ci.ctx, ci.w, ci.h);
      if (d.curve.length < 3) return;
      xyChart(ci.ctx, { x: 4, y: 4, w: ci.w - 8, h: ci.h - 8 }, [{ xs: d.curve.map((x) => x.ts), ys: d.curve.map((x) => x.v), color: d.day >= 0 ? C.buy : C.sell }], { xFmt: hm, yFmt: (y) => fmtUsd(y, 0), zeroLine: true, title: 'Today (SIM)' });
    },
    () => false,
    5,
  );
  useEffect(() => poke(), [now, poke]);

  const cards: [string, string, string, string][] = [
    ['Today', usd(d.day), cls(d.day), 'Change of the simulated account since 00:00 UTC'],
    ['Closed today', usd(d.closed), cls(d.closed), `Result of ${d.trades} fills after ${fmtUsd(d.fees)} of fees; funding not included`],
    ['Open', usd(open), cls(open), `${pos.length} open positions at the last price`],
    ['If every stop fills', pos.length ? usd(atStops) : '—', cls(atStops), 'Result of the open positions from their entry if every protecting stop fills at its price'],
    ['Positions with no stop', pos.length ? String(naked) : '—', naked ? 'warn-t' : 'dim', 'Positions with some quantity that no stop protects'],
    ['Room to daily limit', Number.isFinite(d.room) ? fmtUsd(d.room) : '—', d.room < paper.cfg.limits.maxDailyLoss * 0.25 ? 'warn-t' : '', 'Loss left before the daily loss limit of the simulated account'],
    ['Best of the day', usd(d.peak), '', 'Highest point of the day’s result'],
    ['Given back', fmtUsd(d.givenBack), d.givenBack > 0 ? 'sell-t' : 'dim', 'Fall from the best point of the day'],
  ];
  return (
    <div className="grow scroll" style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))', gap: 4, flex: 'none' }}>
        {cards.map(([k, v, c, t]) => (
          <div key={k} className="card" title={t}>
            <div className="gauge-label">{k}</div>
            <div className={'mono ' + c}>{v}</div>
          </div>
        ))}
      </div>
      {queue > 0 && (
        <div className="pad">
          <button className="ghost" onClick={write}>
            {queue} {queue === 1 ? 'trade has' : 'trades have'} no note yet →
          </button>
        </div>
      )}
      {d.curve.length >= 3 && (
        <div className="canvas-host" style={{ height: 130, flex: 'none' }}>
          <canvas ref={cv.ref} role="img" aria-label="Result of the day" />
        </div>
      )}
      {pos.length > 0 && (
        <table className="t">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Position (SIM)</th>
              <th>Size</th>
              <th>Entry</th>
              <th>Last</th>
              <th>Open</th>
              <th>At stop</th>
              <th>No stop</th>
            </tr>
          </thead>
          <tbody>
            {pos.map(({ p, mark, risk }) => (
              <tr key={p.symbol}>
                <td style={{ textAlign: 'left' }}>{p.symbol}</td>
                <td className={cls(p.qty)}>{fmtNum(p.qty, 4)}</td>
                <td>{fmtPx(p.avgPx)}</td>
                <td>{Number.isFinite(mark) ? fmtPx(mark) : '—'}</td>
                <td className={cls(p.qty * (mark - p.avgPx))}>{usd(p.qty * (mark - p.avgPx))}</td>
                <td className={cls(risk.atStop)}>{risk.covered ? usd(risk.atStop) : '—'}</td>
                <td className={risk.naked ? 'warn-t' : 'dim'}>{risk.naked ? fmtNum(risk.naked, 4) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', padding: 6 }}>
        <div style={{ flex: '1 1 260px' }}>
          <div className="gauge-label">Releases, next 24 hours</div>
          {eco.err && <div className="err">{eco.err}</div>}
          {eco.data && !events.length && <div className="dim">No important release.</div>}
          {events.map((e, i) => (
            <div key={i} style={{ opacity: e.ts < now ? 0.5 : 1 }}>
              <span className="mono">{hm(e.ts)}</span> <span className={e.impact === 'High' ? 'sell-t' : 'warn-t'}>{e.country}</span> {e.title} <span className="dim">{e.ts > now ? `in ${ago(e.ts - now)}` : `${ago(now - e.ts)} ago`}</span>
            </div>
          ))}
          <div className="dim" style={{ fontSize: 10.5 }}>High impact anywhere, medium impact in the US. Reminders: ECO panel.</div>
        </div>
        <div style={{ flex: '1 1 260px' }}>
          <div className="gauge-label">Headlines</div>
          {news.err && <div className="err">{news.err}</div>}
          {news.data && !heads.length && <div className="dim">None in the last 24 hours.</div>}
          {heads.map((n) => (
            <div key={n.id}>
              <span className="dim mono">{hm(n.ts)}</span>{' '}
              <a href={/^https?:/.test(n.link) ? n.link : undefined} target="_blank" rel="noreferrer">
                {n.title}
              </a>{' '}
              <span className="dim">{n.source}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
