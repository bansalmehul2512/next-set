// The progression rules. Pure functions: same history in, same advice out.
import type { ExerciseTemplate, HistorySet, RepRange, RoutineExercise } from './types.ts';
import { assumedStep, showWeight, tidy, type Unit } from './units.ts';

export type Feel = 'good' | 'rough';
export type Action = 'increase' | 'add-reps' | 'hold' | 'reduce' | 'no-data';
export type Confidence = 'high' | 'medium' | 'low';

export interface Session {
  workoutId: string;
  date: string;
  sets: HistorySet[];
}

export interface Target {
  weight_kg: number | null;
  reps: number | null;
  duration_seconds: number | null;
}

export interface Proposal {
  action: Action;
  current: Target;
  proposed: Target;
  /** What a one-off session should use: the suggestion, or last time's weight when an increase rests on thin evidence. */
  today: Target;
  /** What was lifted last time, for weighted exercises. */
  last: { weight_kg: number; days: number } | null;
  /** True when approving would alter the routine. */
  changes: boolean;
  /** True when the suggestion asks for no more than the routine already does. */
  easier: boolean;
  confidence: Confidence;
  /** Why the evidence is thin; empty otherwise. */
  thin: string;
  reason: string;
  limits: string[];
  /** Most recent sessions first. */
  evidence: Session[];
}

const DEFAULT_RANGE: RepRange = { start: 8, end: 12 };
export const RECENT_DAYS = 21; // older than this: no increases
export const STALE_DAYS = 60; // older than this: come back lighter
const FAR_ABOVE = 4; // reps past the top of the range that mean one step is not enough
const HARD_RPE = 9.5;
const DAY = 86_400_000;

/** Weighted exercise types this version can reason about. */
const LOADED = new Set(['weight_reps', 'bodyweight_weighted', 'bodyweight_assisted']);

const round = (n: number) => Math.round(n * 1e4) / 1e4;
const e1rm = (w: number, reps: number) => w * (1 + reps / 30); // Epley

/** Hevy names a logged workout after its routine, which marks the ones that were light on purpose. */
export const isEased = (title?: string | null) => / · easing in \d of \d$/.test(title ?? '');

/** Group working sets (no warm-ups or drop sets) into sessions, newest first. Easing-in workouts say nothing about strength. */
export function toSessions(all: HistorySet[]): Session[] {
  const usual = all.filter((s) => !isEased(s.workout_title));
  const history = usual.length ? usual : all;
  const byWorkout = new Map<string, Session>();
  for (const set of history) {
    if (set.set_type !== 'normal' && set.set_type !== 'failure') continue;
    let session = byWorkout.get(set.workout_id);
    if (!session) {
      session = { workoutId: set.workout_id, date: set.workout_start_time, sets: [] };
      byWorkout.set(set.workout_id, session);
    }
    session.sets.push(set);
  }
  return [...byWorkout.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/** The weight used for most sets in a session; ties go to the heavier (for assisted: less help). */
function workingSets(session: Session, assisted: boolean): HistorySet[] {
  const groups = new Map<number, HistorySet[]>();
  for (const s of session.sets) {
    if (s.weight_kg == null || s.reps == null) continue;
    groups.set(s.weight_kg, [...(groups.get(s.weight_kg) ?? []), s]);
  }
  const ranked = [...groups.entries()].sort(
    (a, b) => b[1].length - a[1].length || (assisted ? a[0] - b[0] : b[0] - a[0]),
  );
  return ranked[0]?.[1] ?? [];
}

/**
 * The next weight up (+1) or down (-1). Prefers a weight this person has actually
 * logged, so the step matches their equipment; otherwise assumes 2.5 kg or 5 lb.
 */
export function stepWeight(weight: number, direction: 1 | -1, logged: number[], unit: Unit = 'kg') {
  const minStep = weight < 15 ? 0.5 : 1;
  const maxStep = Math.max(5, weight * 0.1);
  const near = logged
    .filter((w) => {
      const diff = (w - weight) * direction;
      return diff >= minStep && diff <= maxStep;
    })
    .sort((a, b) => (a - b) * direction);
  if (near.length) return { weight: near[0], assumed: false };
  return { weight: round(Math.max(0, weight + assumedStep(unit) * direction)), assumed: true };
}

/** Round to the closest weight the person has logged, if one is close; else to 0.5 kg or 2.5 lb. */
export function snap(weight: number, logged: number[], unit: Unit): number {
  const closest = [...logged].sort((a, b) => Math.abs(a - weight) - Math.abs(b - weight))[0];
  if (closest != null && Math.abs(closest - weight) <= Math.max(1.25, weight * 0.04)) return closest;
  return tidy(weight, unit);
}

/** Typical session-to-session swing in estimated 1RM, as a percentage. */
export function noisePercent(sessions: Session[], assisted: boolean): number | null {
  const bests = sessions
    .slice(0, 8)
    .map((s) => Math.max(0, ...workingSets(s, assisted).map((x) => e1rm(x.weight_kg!, x.reps!))))
    .filter((v) => v > 0);
  if (bests.length < 4) return null;
  const swings = bests.slice(1).map((v, i) => Math.abs(bests[i] - v) / v).sort((a, b) => a - b);
  return Math.round(swings[Math.floor(swings.length / 2)] * 100);
}

export function propose(
  exercise: RoutineExercise,
  template: ExerciseTemplate,
  history: HistorySet[],
  options: { feel?: Feel; now?: Date; unit?: Unit } = {},
): Proposal {
  const now = options.now ?? new Date();
  const unit = options.unit ?? 'kg';
  const show = (kg: number) => showWeight(kg, unit);
  const planned = exercise.sets.filter((s) => s.type === 'normal');
  const first = planned[0];
  const current: Target = {
    weight_kg: first?.weight_kg ?? null,
    reps: first?.reps ?? null,
    duration_seconds: first?.duration_seconds ?? null,
  };
  const sessions = toSessions(history);
  // Lighter workouts on the way back from a break are not counted, but they do end the break.
  const eased = Math.max(0, ...history.filter((s) => isEased(s.workout_title)).map((s) => Date.parse(s.workout_start_time)));
  const justEased = sessions.length > 0 && eased > Date.parse(sessions[0].date);
  const feel = justEased ? 'rough' : (options.feel ?? 'good');
  const limits: string[] = [];
  const range = first?.rep_range ?? DEFAULT_RANGE;
  let last: Proposal['last'] = null;
  let thin = '';
  const result = (
    action: Action,
    proposed: Partial<Target>,
    reason: string,
    confidence: Confidence,
  ): Proposal => {
    const next = { ...current, ...proposed };
    const changes =
      planned.length > 0 &&
      planned.some(
        (s) =>
          (next.weight_kg != null && (s.weight_kg == null || Math.abs(s.weight_kg - next.weight_kg) > 0.01)) ||
          (next.reps != null && s.reps !== next.reps) ||
          (next.duration_seconds != null && s.duration_seconds !== next.duration_seconds),
      );
    const cautious = action === 'increase' && confidence === 'low';
    const today = !cautious ? next : last ? { ...current, weight_kg: last.weight_kg, reps: range.end } : current;
    const load = (current.weight_kg == null || next.weight_kg == null ? 0 : next.weight_kg - current.weight_kg) * (template.type === 'bodyweight_assisted' ? -1 : 1);
    const easier = load < 0 || (load === 0 && (next.reps ?? 0) <= (current.reps ?? 0) && (next.duration_seconds ?? 0) <= (current.duration_seconds ?? 0));
    return { action, current, proposed: next, today, last, changes, easier, confidence, thin: confidence === 'low' ? thin : '', reason, limits, evidence: sessions.slice(0, 3) };
  };

  if (!first) return result('no-data', {}, 'This exercise has no working sets in the routine.', 'low');
  if (!sessions.length) {
    return result('no-data', {}, 'You have never logged this exercise, so there is nothing to base a change on.', 'low');
  }

  if (new Set(planned.map((s) => `${s.weight_kg}/${s.reps}/${s.duration_seconds}`)).size > 1) {
    limits.push('Your routine has different targets per set. Approving would make all working sets the same.');
  }
  const age = Math.floor((now.getTime() - (justEased ? eased : Date.parse(sessions[0].date))) / DAY);
  const recentCount = sessions.filter((s) => now.getTime() - Date.parse(s.date) <= 90 * DAY).length;
  if (age > RECENT_DAYS) limits.push(`You last logged this ${age} days ago, so it may not reflect what you can do now.`);
  const rpes = sessions[0].sets.map((s) => s.rpe).filter((r): r is number => r != null);
  if (!rpes.length) limits.push('No RPE logged, so there is no way to tell how close to failure those sets were.');
  const hard = rpes.some((r) => r >= HARD_RPE);
  const base: Confidence =
    justEased ? 'low' : age <= 14 && recentCount >= 3 && rpes.length ? 'high' : age <= RECENT_DAYS && recentCount >= 2 ? 'medium' : 'low';
  thin = age > RECENT_DAYS ? `last done ${age} days ago` : justEased ? 'you have just eased back in' : `only ${recentCount} session in 90 days`;
  if (justEased) limits.push('Your easing-in workouts are not counted, so this goes by your last normal one.');

  if (template.type === 'duration') {
    const done = sessions[0].sets.map((s) => s.duration_seconds).filter((d): d is number => d != null);
    const target = current.duration_seconds;
    if (!done.length || target == null) return result('no-data', {}, 'No timed sets to compare against.', 'low');
    const shortest = Math.min(...done);
    if (age <= RECENT_DAYS && shortest >= target && feel === 'good') {
      return result('increase', { duration_seconds: shortest + 5 }, `Every set last time held at least ${shortest}s (target ${target}s). Add 5s.`, base);
    }
    return result('hold', {}, `Keep ${target}s. Your shortest set last time was ${shortest}s.`, base);
  }

  if (!first.rep_range) limits.push(`The routine has no rep range, so ${range.start}-${range.end} is assumed.`);

  if (template.type === 'reps_only') {
    const reps = sessions[0].sets.map((s) => s.reps).filter((r): r is number => r != null);
    if (!reps.length) return result('no-data', {}, 'No reps logged last time.', 'low');
    const lowest = Math.min(...reps);
    if (lowest >= range.end) {
      limits.push('There is no weight to raise here. A harder variation or added load is your call.');
      // Never lower a target the routine already sets at or above the top.
      const reps = Math.max(current.reps ?? 0, range.end);
      return result('hold', { reps }, `Your lowest set was ${lowest} reps, at or above the top of your ${range.start}-${range.end} range.`, base);
    }
    if (age <= RECENT_DAYS && lowest >= range.start && feel === 'good') {
      return result('add-reps', { reps: lowest + 1 }, `Your lowest set was ${lowest} reps. Aim for ${lowest + 1} on every set.`, base);
    }
    const aim = Math.max(range.start, Math.min(lowest, range.end));
    return result('hold', { reps: aim }, `Aim for ${aim} reps. Your lowest set last time was ${lowest}.`, base);
  }

  if (!LOADED.has(template.type)) {
    return result('no-data', {}, `This version does not handle "${template.type}" exercises, so it leaves them alone.`, 'low');
  }

  const assisted = template.type === 'bodyweight_assisted';
  const harder: 1 | -1 = assisted ? -1 : 1;
  const easier: 1 | -1 = assisted ? 1 : -1;
  const sets = workingSets(sessions[0], assisted);
  if (!sets.length) return result('no-data', {}, 'No weight and reps logged last time.', 'low');

  const weight = sets[0].weight_kg!;
  const lowest = Math.min(...sets.map((s) => s.reps!));
  const logged = [...new Set(history.filter((s) => s.set_type === 'normal' && s.weight_kg != null).map((s) => s.weight_kg!))];
  last = { weight_kg: weight, days: age };
  const did = `${sets.length} set${sets.length > 1 ? 's' : ''} at ${show(weight)}, lowest ${lowest} reps`;

  if (new Set(sessions[0].sets.map((s) => s.weight_kg)).size > 1) {
    limits.push(`Weights varied last time. This is based on the sets at ${show(weight)}.`);
  }
  if (current.weight_kg != null && Math.abs(current.weight_kg - weight) > current.weight_kg * 0.15) {
    limits.push(`Your routine says ${show(current.weight_kg)} but you last used ${show(weight)}. A different machine or gym would explain that; this cannot tell.`);
  }
  const noise = noisePercent(sessions, assisted);
  if (noise != null && noise >= 5) {
    limits.push(`Your estimated 1RM typically swings ${noise}% between sessions, so one good or bad day says little.`);
  }
  const moved = (direction: 1 | -1) => {
    const next = stepWeight(weight, direction, logged, unit);
    if (next.assumed) limits.push(`You have no logged weight one step away, so a ${show(assumedStep(unit))} step is assumed.`);
    return next.weight;
  };
  const mid = Math.round((range.start + range.end) / 2);

  if (age > STALE_DAYS) {
    if (lowest >= range.end + FAR_ABOVE || assisted) {
      return result('hold', { weight_kg: weight, reps: mid }, `Last time (${did}) was ${age} days ago. Restart at the same weight.`, 'low');
    }
    const lighter = snap(weight * 0.9, logged, unit);
    return result('reduce', { weight_kg: lighter, reps: mid }, `Last time (${did}) was ${age} days ago. Come back about 10% lighter.`, 'low');
  }

  if (lowest >= range.end + FAR_ABOVE && !assisted && age <= RECENT_DAYS && feel === 'good' && !hard) {
    const estimate = Math.min(e1rm(weight, lowest) / (1 + mid / 30), weight * 1.2);
    const heavier = Math.max(snap(estimate, logged, unit), moved(harder));
    thin = 'a big jump from a rough estimate';
    limits.push('1RM estimates from high-rep sets are rough. Try the new weight on one set first.');
    return result('increase', { weight_kg: heavier, reps: mid }, `${did}: far above your ${range.start}-${range.end} range, so one small step is not enough (capped at about +20%).`, 'low');
  }

  if (lowest >= range.end) {
    const blocked =
      justEased ? 'you have just eased back in'
      : feel === 'rough' ? 'this is an easier day'
      : hard ? `you logged RPE ${Math.max(...rpes)}`
      : age > RECENT_DAYS ? `it has been ${age} days`
      : sets.length < 2 ? 'one set is thin evidence'
      : null;
    if (blocked) return result('hold', { weight_kg: weight, reps: range.end }, `${did}: you reached the top of the range, but ${blocked}, so repeat it once.`, base);
    return result('increase', { weight_kg: moved(harder), reps: range.start }, `${did}: every set reached ${range.end}, the top of your range. ${assisted ? 'Use less assistance' : 'Go up a step'} and restart at ${range.start} reps.`, base);
  }

  if (lowest >= range.start) {
    const push = age <= RECENT_DAYS && feel === 'good' && !hard;
    const reps = push ? lowest + 1 : lowest;
    return result(push ? 'add-reps' : 'hold', { weight_kg: weight, reps }, `${did}: inside your ${range.start}-${range.end} range. ${push ? `Same weight, aim for ${reps}.` : 'Repeat it.'}`, base);
  }

  const previous = sessions[1] ? workingSets(sessions[1], assisted) : [];
  const missedBefore =
    previous.length > 0 &&
    (previous[0].weight_kg! - weight) * harder >= 0 &&
    Math.min(...previous.map((s) => s.reps!)) < range.start;
  if (missedBefore) {
    return result('reduce', { weight_kg: moved(easier), reps: range.start }, `${did}: under ${range.start} reps two sessions in a row. Step back.`, base);
  }
  return result('hold', { weight_kg: weight, reps: range.start }, `${did}: under ${range.start} reps once. Keep the weight and try again.`, base);
}
