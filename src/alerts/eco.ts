/**
 * Reminders before scheduled economic releases (Journalytix: five minutes before, one minute before, at release).
 * The calendar is a schedule: the reminder says a release is due, never what it was.
 */
import { every } from '../core/clock';
import { ecoCalendar, type EcoEvent } from '../data/markets';
import { notify, speak } from './alerts';

export interface EcoAlertCfg {
  on: boolean;
  impact: string[];
  usdOnly: boolean;
  voice: boolean;
}
export const LEADS = [5, 1, 0];

/** reminders whose time lies in (from, to]; releases at the same minute share one reminder */
export function dueReminders(events: EcoEvent[], from: number, to: number, cfg: Pick<EcoAlertCfg, 'impact' | 'usdOnly'>): { lead: number; ts: number; events: EcoEvent[] }[] {
  const out = new Map<string, { lead: number; ts: number; events: EcoEvent[] }>();
  for (const e of events) {
    if (!cfg.impact.includes(e.impact) || (cfg.usdOnly && e.country !== 'USD')) continue;
    for (const lead of LEADS) {
      const t = e.ts - lead * 60_000;
      if (t <= from || t > to) continue;
      const k = `${lead}|${e.ts}`;
      const g = out.get(k) ?? { lead, ts: e.ts, events: [] };
      g.events.push(e);
      out.set(k, g);
    }
  }
  return [...out.values()].sort((a, b) => a.ts - b.ts || b.lead - a.lead);
}

export function reminderText(r: { lead: number; events: EcoEvent[] }): string {
  const when = r.lead === 0 ? 'due now' : r.lead === 1 ? 'in 1 minute' : `in ${r.lead} minutes`;
  return `${r.events.map((e) => `${e.country} ${e.title}${e.forecast ? ` (forecast ${e.forecast})` : ''}`).join(', ')}: ${when}`;
}

const LS = 'veltrix.ecoAlerts.v1';
const DEF: EcoAlertCfg = { on: false, impact: ['High'], usdOnly: true, voice: false };
export function ecoAlertCfg(): EcoAlertCfg {
  try {
    return { ...DEF, ...JSON.parse(localStorage.getItem(LS) ?? 'null') };
  } catch {
    return DEF;
  }
}
export function setEcoAlertCfg(p: Partial<EcoAlertCfg>) {
  localStorage.setItem(LS, JSON.stringify({ ...ecoAlertCfg(), ...p }));
}

let last = Date.now(),
  retry = 0;
export function startEcoAlerts() {
  const tick = async () => {
    const now = Date.now();
    // after a sleep, say nothing about what is long past
    const from = Math.max(last, now - 60_000);
    last = now;
    const cfg = ecoAlertCfg();
    if (!cfg.on || now < retry) return;
    try {
      for (const r of dueReminders((await ecoCalendar()).events, from, now, cfg)) {
        const text = reminderText(r);
        notify('ECO', text, r.lead === 0 ? 1100 : 700);
        if (cfg.voice) speak(text);
      }
    } catch {
      retry = now + 600_000; // no calendar: the ECO panel says so
    }
  };
  return every(() => void tick(), 5000);
}
