// A "recovery source" answers one question: how much of the session suits today?
// Readings are held in memory only; nothing from a wearable is written to disk.
import { OURA as OURA_AUTH, WHOOP as WHOOP_AUTH, signedGet, type Credentials } from './oauth.ts';

/** Full session, one set fewer, or the two main lifts only. */
export type Level = 'full' | 'lighter' | 'minimum';

export interface Reading {
  day: string;
  level: Level;
  summary: string;
}

export interface Source {
  label: string;
  /** Null when there is nothing from today or yesterday. */
  read(now: Date): Promise<Reading | null>;
}

const WHOOP = { full: 67, lighter: 34 }; // Whoop's green, yellow and red bands
const OURA = { full: 70, lighter: 60 }; // our thresholds on the 0-100 readiness score

const levelFor = (score: number, bands: { full: number; lighter: number }): Level =>
  score >= bands.full ? 'full' : score >= bands.lighter ? 'lighter' : 'minimum';

export function localDay(date: Date, offsetDays = 0): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const isFresh = (day: string, now: Date) => day === localDay(now) || day === localDay(now, -1);

export function whoopSource(c: Credentials, fetcher: typeof fetch = fetch): Source {
  const get = signedGet(WHOOP_AUTH, c, fetcher);
  return {
    label: WHOOP_AUTH.label,
    async read(now) {
      const data = await get('https://api.prod.whoop.com/developer/v2/recovery?limit=5');
      const latest = (data.records as any[])
        .filter((r) => r.score_state === 'SCORED' && !r.score.user_calibrating)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
      if (!latest) return null;
      const day = localDay(new Date(latest.created_at));
      const score = latest.score.recovery_score;
      return isFresh(day, now) ? { day, level: levelFor(score, WHOOP), summary: `recovery ${score}%` } : null;
    },
  };
}

export function ouraSource(c: Credentials, fetcher: typeof fetch = fetch): Source {
  const get = signedGet(OURA_AUTH, c, fetcher);
  return {
    label: OURA_AUTH.label,
    async read(now) {
      const range = `start_date=${localDay(now, -1)}&end_date=${localDay(now, 1)}`;
      const data = await get(`https://api.ouraring.com/v2/usercollection/daily_readiness?${range}`);
      const latest = (data.data as any[])
        .filter((r) => r.score != null && isFresh(r.day, now))
        .sort((a, b) => b.day.localeCompare(a.day))[0];
      return latest ? { day: latest.day, level: levelFor(latest.score, OURA), summary: `readiness ${latest.score}` } : null;
    },
  };
}
