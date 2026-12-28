// All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackRecord } from '../src/record.ts';
import { withAim } from '../src/routine.ts';
import type { HistorySet, RoutineExercise } from '../src/types.ts';
import { showWeight, toKg } from '../src/units.ts';

const exercise: RoutineExercise = {
  title: 'Press', exercise_template_id: 't', superset_id: null, rest_seconds: 60, notes: null,
  sets: [{ type: 'normal', weight_kg: 40, reps: 8, distance_meters: null, duration_seconds: null, custom_metric: null, rep_range: { start: 6, end: 10 } }],
};
const session = (day: number, weight: number, reps: number[]): HistorySet[] =>
  reps.map((r) => ({ workout_id: `w${day}`, workout_start_time: `2027-01-${String(day).padStart(2, '0')}T12:00:00Z`, weight_kg: weight, reps: r, duration_seconds: null, rpe: null, set_type: 'normal' }));

test('replays past advice and counts only times the suggested weight was used', () => {
  const history = [
    ...session(1, 40, [7, 7]), // then: 40 kg, aim 8
    ...session(4, 40, [8, 8]), // reached. then: aim 9
    ...session(7, 40, [9, 8]), // missed on one set. then: aim 9
    ...session(10, 50, [8, 8]), // used another weight, so not counted
  ];
  const record = trackRecord(exercise, { id: 't', title: 'Press', type: 'weight_reps' }, history);
  assert.deepEqual(record['add-reps'], { suggested: 3, used: 2, reached: 1 });
});

test('later sessions cannot influence earlier advice', () => {
  const past = [...session(1, 40, [7, 7]), ...session(4, 40, [8, 8])];
  const template = { id: 't', title: 'Press', type: 'weight_reps' };
  const before = trackRecord(exercise, template, past)['add-reps'];
  const after = trackRecord(exercise, template, [...past, ...session(7, 60, [3, 3])])['add-reps'];
  assert.deepEqual([after.used, after.reached], [before.used, before.reached]);
});

test('the rep note replaces only its own line', () => {
  assert.equal(withAim(null, 6), 'Aim: 6 reps');
  assert.equal(withAim('Aim: 6 reps\nElbows in', 7), 'Aim: 7 reps\nElbows in');
  assert.equal(withAim('Aim: 6 reps then rest', 7), 'Aim: 7 reps\nAim: 6 reps then rest');
});

test('pounds survive the trip through kilograms', () => {
  for (const lb of [2.5, 45, 135, 227.5]) assert.equal(showWeight(toKg(lb, 'lb'), 'lb'), `${lb} lb`);
});
