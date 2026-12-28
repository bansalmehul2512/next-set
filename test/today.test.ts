// All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildToday, mainLifts } from '../src/routine.ts';
import type { ExerciseTemplate, Routine, RoutineSet } from '../src/types.ts';

const set = (type: RoutineSet['type']): RoutineSet => ({ type, weight_kg: 10, reps: 8, distance_meters: null, duration_seconds: null, custom_metric: null });
const template = (id: string, secondary: string[], equipment: string): ExerciseTemplate => ({ id, title: id, type: 'weight_reps', secondary_muscle_groups: secondary, equipment });
const templates = [template('fly', [], 'machine'), template('bench', ['a', 'b'], 'dumbbell'), template('pull', ['a'], 'machine'), template('press', ['a'], 'dumbbell')];
const routine: Routine = {
  id: 'r', title: 'Push', folder_id: 1, updated_at: '',
  exercises: templates.map((t) => ({ title: t.id, exercise_template_id: t.id, superset_id: 1, rest_seconds: 60, notes: null, sets: [set('warmup'), set('normal'), set('normal'), set('normal')] })),
};
const types = (level: 'full' | 'lighter' | 'minimum') => buildToday(routine, level, new Map(), templates).exercises;

test('a lighter day drops one working set and keeps the warm-up', () => {
  assert.deepEqual(types('lighter')[0].sets.map((s) => s.type), ['warmup', 'normal', 'normal']);
  assert.equal(types('full')[0].sets.length, 4);
  assert.equal(routine.exercises[0].sets.length, 4, 'the original is untouched');
});

test('a minimum day keeps the two main lifts without supersets', () => {
  assert.deepEqual([...mainLifts(templates)].sort(), [1, 3]);
  assert.deepEqual(types('minimum').map((e) => [e.exercise_template_id, e.superset_id]), [['bench', null], ['press', null]]);
});
