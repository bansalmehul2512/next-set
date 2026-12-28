// Replays the rules over someone's past sessions: what would Next Set have said
// before each one, and what happened when they used the weight it would have suggested?
import { propose, toSessions } from './engine.ts';
import type { ExerciseTemplate, HistorySet, RoutineExercise } from './types.ts';
import type { Unit } from './units.ts';

export interface Tally {
  /** Times the advice would have been given. */
  suggested: number;
  /** Of those, times the person used that weight. */
  used: number;
  /** Of those, times every set at that weight reached the suggested reps. */
  reached: number;
}

export type Advice = 'add-reps' | 'increase';
export type TrackRecord = Record<Advice, Tally>;

const empty = (): TrackRecord => ({
  'add-reps': { suggested: 0, used: 0, reached: 0 },
  increase: { suggested: 0, used: 0, reached: 0 },
});

export function trackRecord(exercise: RoutineExercise, template: ExerciseTemplate, history: HistorySet[], unit: Unit = 'kg'): TrackRecord {
  const record = empty();
  if (template.type !== 'weight_reps') return record;
  const sessions = toSessions(history).reverse(); // oldest first
  for (let i = 0; i < sessions.length - 1; i++) {
    const next = sessions[i + 1];
    // Only what was known at the time: sessions up to i, seen on the day of the next one.
    const known = sessions.slice(0, i + 1).flatMap((s) => s.sets);
    const { action, proposed } = propose(exercise, template, known, { now: new Date(next.date), unit });
    if ((action !== 'add-reps' && action !== 'increase') || proposed.weight_kg == null) continue;
    const tally = record[action];
    tally.suggested++;
    const reps = next.sets
      .filter((s) => s.weight_kg != null && s.reps != null && Math.abs(s.weight_kg - proposed.weight_kg!) <= 0.5)
      .map((s) => s.reps!);
    if (!reps.length) continue;
    tally.used++;
    if (Math.min(...reps) >= proposed.reps!) tally.reached++;
  }
  return record;
}

export function combine(records: TrackRecord[]): TrackRecord {
  const total = empty();
  for (const record of records) {
    for (const advice of ['add-reps', 'increase'] as const) {
      for (const field of ['suggested', 'used', 'reached'] as const) total[advice][field] += record[advice][field];
    }
  }
  return total;
}
