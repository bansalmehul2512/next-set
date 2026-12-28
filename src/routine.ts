// Turns a fetched routine into the body for PUT /v1/routines/{id}.
// PUT replaces the whole routine, so everything not being changed must be sent back.
import type { Target } from './engine.ts';
import type { Level } from './recovery.ts';
import type { ExerciseTemplate, Routine } from './types.ts';

/** Marks the one routine Next Set creates and overwrites. */
export const TODAY = 'Next Set today: ';

const AIM = /^Aim: \d+ reps$/;

/** Hevy shows a set's rep range instead of its reps, so the target goes in the note. Keeps everything else in it. */
export function withAim(notes: string | null | undefined, reps: number): string {
  const others = (notes ?? '').split('\n').filter((line) => !AIM.test(line.trim()));
  return [`Aim: ${reps} reps`, ...others].join('\n').trim();
}

export function buildUpdate(routine: Routine, changes: Map<number, Target>) {
  return {
    routine: {
      title: routine.title,
      // GET does not always return routine notes; sending null could erase them.
      ...(routine.notes != null ? { notes: routine.notes } : {}),
      exercises: routine.exercises.map((exercise, index) => {
        const target = changes.get(index);
        return {
          exercise_template_id: exercise.exercise_template_id,
          superset_id: exercise.superset_id ?? null,
          rest_seconds: exercise.rest_seconds ?? null,
          notes:
            target?.reps != null && exercise.sets.some((s) => s.type === 'normal' && s.rep_range)
              ? withAim(exercise.notes, target.reps)
              : (exercise.notes ?? null),
          sets: exercise.sets.map((set) => {
            const next = target && set.type === 'normal' ? target : null;
            return {
              type: set.type,
              weight_kg: next?.weight_kg ?? set.weight_kg ?? null,
              reps: next?.reps ?? set.reps ?? null,
              distance_meters: set.distance_meters ?? null,
              duration_seconds: next?.duration_seconds ?? set.duration_seconds ?? null,
              custom_metric: set.custom_metric ?? null,
              ...(set.rep_range ? { rep_range: set.rep_range } : {}),
            };
          }),
        };
      }),
    },
  };
}

/** The two exercises working the most muscles; free weights win ties, then routine order. */
export function mainLifts(templates: ExerciseTemplate[]): Set<number> {
  const rank = (t: ExerciseTemplate) =>
    (t.secondary_muscle_groups?.length ?? 0) * 2 + (t.equipment === 'barbell' || t.equipment === 'dumbbell' ? 1 : 0);
  const order = templates.map((t, i) => [rank(t), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  return new Set(order.slice(0, 2).map(([, i]) => i));
}

/** A copy of the routine sized for today. The original is not touched. */
export function buildToday(routine: Routine, level: Level, changes: Map<number, Target>, templates: ExerciseTemplate[]) {
  let exercises = buildUpdate(routine, changes).routine.exercises;
  if (level === 'lighter') {
    exercises = exercises.map((exercise) => {
      const working = exercise.sets.flatMap((s, i) => (s.type === 'normal' || s.type === 'failure' ? [i] : []));
      const drop = working.length > 1 ? working.at(-1) : -1;
      return { ...exercise, sets: exercise.sets.filter((_, i) => i !== drop) };
    });
  }
  if (level === 'minimum') {
    const keep = mainLifts(templates);
    exercises = exercises.filter((_, i) => keep.has(i)).map((e) => ({ ...e, superset_id: null }));
  }
  const notes = {
    full: 'Full session.',
    lighter: 'Lighter day: one set fewer per exercise, no increases.',
    minimum: 'Minimum day: two main lifts only. Stop with about 3 reps in reserve (RPE 7).',
  }[level];
  return { title: TODAY + routine.title, notes: `${notes} Made by Next Set; overwritten next time.`, exercises };
}
