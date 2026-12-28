// Easing back in after time off: the next few workouts start lighter and step back up to normal.
// Nothing is stored on the server. The break and the workouts done since both come from the Hevy log.
import { RECENT_DAYS, STALE_DAYS, isEased, propose, snap, type Proposal } from './engine.ts';
import { TODAY, buildUpdate } from './routine.ts';
import type { ExerciseTemplate, HistorySet, Routine } from './types.ts';
import { showWeight, type Unit } from './units.ts';

const DAY = 86_400_000;
export const LENGTHS = [2, 3, 4];
const DEFAULT_LENGTH = 3;

/** What the person picked, kept in a cookie. A length of 0 means "train as usual". */
export interface EaseChoice {
  length: number;
  /** Workouts after this moment (in ms) count towards easing in. */
  from: number;
}

export interface Ramp extends EaseChoice {
  /** Which workout comes next, from 1. */
  step: number;
  /** Days without lifting around `from`. */
  daysOff: number;
  /** Share of the earlier weight and of the working sets to do. Our own rule of thumb. */
  weight: number;
  sets: number;
}

export function readChoice(text: string): EaseChoice | null {
  const match = text.match(/^([0234])\.(\d{1,13})$/);
  return match && { length: Number(match[1]), from: Number(match[2]) };
}

/** The ramp to offer now, if any. A long enough break starts one; a choice made since then wins. */
export function findRamp(lifts: string[], choice: EaseChoice | null, now: Date): Ramp | null {
  const times = lifts.map((d) => Date.parse(d)).filter((t) => t <= now.getTime()).sort((a, b) => b - a);
  const days = (later: number, earlier: number) => Math.floor((later - earlier) / DAY);
  const gap = times.findIndex((t, i) => days(times[i - 1] ?? now.getTime(), t) > RECENT_DAYS);
  let plan: EaseChoice | null = gap < 0 ? null : { length: DEFAULT_LENGTH, from: times[gap] };
  if (choice && (!plan || choice.from >= plan.from)) plan = choice;
  if (!plan) return null;

  const { length, from } = plan;
  const since = times.filter((t) => t > from);
  if (since.length >= length) return null;
  const before = times.find((t) => t <= from);
  const daysOff = before == null ? 0 : days(since.at(-1) ?? now.getTime(), before);
  const left = (length - since.length) / length; // 1 at the first workout, nearing 0 at the last
  return {
    length, from, daysOff,
    step: since.length + 1,
    weight: 1 - (daysOff > STALE_DAYS ? 0.3 : 0.2) * left,
    sets: 1 - 0.5 * left,
  };
}

export const percent = (share: number) => `${Math.round(share * 100)}%`;

/** Working sets to keep out of `count`, never fewer than one. */
export const keepSets = (count: number, share: number) => Math.max(1, Math.ceil(count * share - 1e-9));

/** A copy of the routine for the next easing-in workout, with the reasoning for each exercise. */
export function easeSession(routine: Routine, templates: ExerciseTemplate[], histories: HistorySet[][], ramp: Ramp, now: Date, unit: Unit) {
  // Drop sets go, and sets to failure become ordinary ones.
  const gentle: Routine = {
    ...routine,
    exercises: routine.exercises.map((e) => {
      const sets = e.sets.filter((s) => s.type !== 'dropset').map((s) => (s.type === 'failure' ? { ...s, type: 'normal' as const } : s));
      const keep = keepSets(sets.filter((s) => s.type === 'normal').length, ramp.sets);
      let seen = 0;
      return { ...e, sets: sets.filter((s) => s.type !== 'normal' || ++seen <= keep) };
    }),
  };
  const advice = gentle.exercises.map((exercise, i): Proposal => {
    // Measured from what was lifted before the break, not from the lighter workouts since.
    const earlier = histories[i].filter((s) => Date.parse(s.workout_start_time) <= ramp.from);
    const p = propose(exercise, templates[i], earlier.length ? earlier : histories[i], { feel: 'rough', now, unit });
    if (p.action === 'no-data') return p;
    if (!p.last || templates[i].type === 'bodyweight_assisted') {
      return { ...p, action: 'hold', reason: `Workout ${ramp.step} of ${ramp.length}: no weight to take a share of here, so only the number of sets comes down.`, today: p.last ? { ...p.today, weight_kg: p.last.weight_kg } : p.today };
    }
    const usual = p.last.weight_kg;
    const lighter = [...new Set(histories[i].map((s) => s.weight_kg).filter((w): w is number => w != null && w < usual))];
    // Never more than an ordinary easier day would use, which is already lighter for exercises not done in a long time.
    const weight = Math.min(p.today.weight_kg ?? usual, snap(usual * ramp.weight, lighter, unit));
    return {
      ...p,
      action: 'reduce',
      today: { ...p.today, weight_kg: weight },
      reason: `Workout ${ramp.step} of ${ramp.length}: about ${percent(weight / usual)} of the ${showWeight(usual, unit)} you used before. If your gym does not have this weight, take the next one down.`,
      limits: ['The percentages are a rule of thumb, not worked out from your log.', ...p.limits],
    };
  });
  const targets = new Map(advice.flatMap((p, i) => (p.action === 'no-data' ? [] : [[i, p.today] as const])));
  const exercises = buildUpdate(gentle, targets).routine.exercises.map((e, i) => {
    const top = advice[i].action === 'reduce' ? advice[i].today.weight_kg! : Infinity;
    // A warm-up should never be heavier than the sets it prepares for.
    return { ...e, sets: e.sets.map((s) => (s.type === 'warmup' && s.weight_kg != null ? { ...s, weight_kg: Math.min(s.weight_kg, top) } : s)) };
  });
  const title = `${TODAY}${routine.title} · easing in ${ramp.step} of ${ramp.length}`;
  if (!isEased(title)) throw new Error('Easing-in workouts must be recognisable by their title');
  return {
    advice,
    routine: {
      title,
      notes: `Easing back in, workout ${ramp.step} of ${ramp.length}: about ${percent(ramp.weight)} of your earlier weights and fewer sets. Made by Next Set; overwritten next time.`,
      exercises,
    },
  };
}
