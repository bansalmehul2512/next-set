// Apple Watch. Apple has no web API for Health data, so this reads files:
//   export.xml       from the Health app's "Export All Health Data" (history)
//   YYYY-MM-DD.json  one small file per day, e.g. written by an iOS Shortcut
// The rule below is ours, not Apple's. It counts how many of HRV, resting heart
// rate and sleep are clearly worse than your own last 28 days.
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { localDay, type Reading, type Source } from './recovery.ts';

export interface DayStats {
  day: string;
  hrv_ms?: number;
  resting_hr?: number;
  sleep_hours?: number;
}

const HRV = 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN';
const RHR = 'HKQuantityTypeIdentifierRestingHeartRate';
const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis';
const MIN_BASELINE = 14;

const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const attribute = (line: string, name: string) => line.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? '';
/** "2026-12-27 07:12:00 +0530" to epoch milliseconds. */
const time = (s: string) => Date.parse(`${s.slice(0, 10)}T${s.slice(11, 19)}${s.slice(20, 23)}:${s.slice(23)}`);

/** Sleep ending in the evening belongs to the next morning. */
function sleepDay(end: string): string {
  const day = end.slice(0, 10);
  if (Number(end.slice(11, 13)) < 18) return day;
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** Total length of overlapping intervals, so two apps logging one night count once. */
function coveredHours(intervals: [number, number][]): number {
  let total = 0;
  let reached = -Infinity;
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, end - Math.max(start, reached));
    reached = Math.max(reached, end);
  }
  return total / 3_600_000;
}

export async function parseExport(path: string, since: string): Promise<DayStats[]> {
  const days = new Map<string, { hrv: number[]; rhr: number[]; sleep: [number, number][] }>();
  const entry = (day: string) => {
    let value = days.get(day);
    if (!value) days.set(day, (value = { hrv: [], rhr: [], sleep: [] }));
    return value;
  };

  // The export can be hundreds of MB, so it is read line by line.
  for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    if (!line.includes('<Record ')) continue;
    const type = attribute(line, 'type');
    if (type !== HRV && type !== RHR && type !== SLEEP) continue;
    const end = attribute(line, 'endDate');
    const day = type === SLEEP ? sleepDay(end) : end.slice(0, 10);
    if (day < since) continue;
    if (type === SLEEP) {
      if (!attribute(line, 'value').includes('Asleep')) continue;
      entry(day).sleep.push([time(attribute(line, 'startDate')), time(end)]);
    } else {
      const value = Number(attribute(line, 'value'));
      if (value > 0) entry(day)[type === HRV ? 'hrv' : 'rhr'].push(value);
    }
  }

  return [...days].map(([day, v]) => ({
    day,
    ...(v.hrv.length ? { hrv_ms: average(v.hrv) } : {}),
    ...(v.rhr.length ? { resting_hr: average(v.rhr) } : {}),
    ...(v.sleep.length ? { sleep_hours: coveredHours(v.sleep) } : {}),
  }));
}

const SIGNALS = [
  { key: 'hrv_ms', name: 'HRV', unit: ' ms', worse: (v: number, mean: number, sd: number) => v < mean - sd },
  { key: 'resting_hr', name: 'resting HR', unit: ' bpm', worse: (v: number, mean: number, sd: number) => v > mean + Math.max(sd, 2) },
  { key: 'sleep_hours', name: 'sleep', unit: ' h', worse: (v: number, mean: number) => v < 6 || v < mean - 1.5 },
] as const;

export function assess(days: DayStats[], now: Date): Reading | null {
  const today = localDay(now);
  const latest =
    days.find((d) => d.day === today) ?? days.find((d) => d.day === localDay(now, -1));
  if (!latest) return null;
  const from = new Date(Date.parse(`${latest.day}T00:00:00Z`) - 28 * 86_400_000).toISOString().slice(0, 10);
  const history = days.filter((d) => d.day >= from && d.day < latest.day);

  const notes: string[] = [];
  let worse = 0;
  for (const signal of SIGNALS) {
    const value = latest[signal.key];
    const past = history.map((d) => d[signal.key]).filter((v): v is number => v != null);
    if (value == null || past.length < MIN_BASELINE) continue;
    const mean = average(past);
    const sd = Math.sqrt(past.reduce((a, v) => a + (v - mean) ** 2, 0) / (past.length - 1));
    if (signal.worse(value, mean, sd)) worse++;
    const shown = (n: number) => Math.round(n * 10) / 10;
    notes.push(`${signal.name} ${shown(value)}${signal.unit} (usual ${shown(mean)})`);
  }
  return {
    day: latest.day,
    level: worse >= 2 ? 'minimum' : worse === 1 ? 'lighter' : 'full',
    summary: notes.join(', ') || `not enough history to judge (needs ${MIN_BASELINE} days)`,
  };
}

export function appleSource(dir: string): Source {
  let cache: { key: string; days: DayStats[] } | null = null;

  async function exported(since: string): Promise<DayStats[]> {
    const path = join(dir, 'export.xml');
    let modified: number;
    try {
      modified = (await stat(path)).mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const key = `${modified}/${since}`;
    if (cache?.key !== key) cache = { key, days: await parseExport(path, since) };
    return cache.days;
  }

  return {
    label: 'Apple Watch',
    async read(now) {
      const since = localDay(now, -60);
      const days = new Map((await exported(since)).map((d) => [d.day, d]));
      // Daily files win over the export for the same day.
      for (const name of await readdir(dir)) {
        const day = name.match(/^(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
        if (!day || day < since) continue;
        const file = JSON.parse(await readFile(join(dir, name), 'utf8'));
        const stats: DayStats = { ...days.get(day), day };
        for (const { key } of SIGNALS) if (Number(file[key]) > 0) stats[key] = Number(file[key]);
        days.set(day, stats);
      }
      return assess([...days.values()], now);
    },
  };
}
