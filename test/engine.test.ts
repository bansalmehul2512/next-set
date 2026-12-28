// All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { propose, stepWeight, toSessions } from '../src/engine.ts';
import type { ExerciseTemplate, HistorySet, RoutineExercise } from '../src/types.ts';

const NOW = new Date('2027-01-10T12:00:00Z');
const loaded: ExerciseTemplate = { id: 't', title: 'Press', type: 'weight_reps' };

const routine = (weight: number | null = 40, reps = 8, extra: Partial<RoutineExercise['sets'][number]> = {}): RoutineExercise => ({
  title: 'Press', exercise_template_id: 't', superset_id: null, rest_seconds: 60, notes: null,
  sets: [1, 2, 3].map(() => ({
    type: 'normal', weight_kg: weight, reps, distance_meters: null, duration_seconds: null,
    custom_metric: null, rep_range: { start: 6, end: 10 }, ...extra,
  })),
});

const session = (daysAgo: number, weight: number | null, reps: number[], more: Partial<HistorySet> = {}): HistorySet[] =>
  reps.map((r) => ({
    workout_id: `w${daysAgo}`,
    workout_start_time: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
    weight_kg: weight, reps: r, duration_seconds: null, rpe: null, set_type: 'normal', ...more,
  }));

const run = (history: HistorySet[], options = {}, exercise = routine(), template = loaded) =>
  propose(exercise, template, history, { now: NOW, ...options });

test('goes up a step when every set reaches the top of the range', () => {
  const p = run([...session(3, 40, [10, 10, 10]), ...session(10, 42, [6])]);
  assert.equal(p.action, 'increase');
  assert.deepEqual([p.proposed.weight_kg, p.proposed.reps], [42, 6]);
});

test('adds a rep while inside the range', () => {
  const p = run(session(3, 40, [9, 8, 7]));
  assert.equal(p.action, 'add-reps');
  assert.deepEqual([p.proposed.weight_kg, p.proposed.reps], [40, 8]);
});

test('holds after one miss and backs off after two', () => {
  assert.equal(run(session(3, 40, [5, 5, 5])).action, 'hold');
  const p = run([...session(3, 40, [5, 5, 5]), ...session(10, 40, [5, 4, 4])]);
  assert.equal(p.action, 'reduce');
  assert.equal(p.proposed.weight_kg, 37.5);
});

test('never increases when rough, very hard, or after a break', () => {
  assert.equal(run(session(3, 40, [10, 10, 10]), { feel: 'rough' }).action, 'hold');
  assert.equal(run(session(3, 40, [10, 10, 10], { rpe: 10 })).action, 'hold');
  assert.equal(run(session(30, 40, [10, 10, 10])).action, 'hold');
  assert.equal(run(session(90, 40, [8, 8, 8])).proposed.weight_kg, 36);
});

test('jumps further, with low confidence, when reps are far above the range', () => {
  const p = run(session(3, 40, [20, 20, 20]));
  assert.equal(p.action, 'increase');
  assert.equal(p.proposed.weight_kg, 48);
  assert.equal(p.confidence, 'low');
});

test('assisted exercises progress by lowering the assistance', () => {
  const p = run(session(3, 30, [10, 10, 10]), {}, routine(30), { ...loaded, type: 'bodyweight_assisted' });
  assert.equal(p.proposed.weight_kg, 27.5);
});

test('leaves untracked and unsupported exercises alone', () => {
  assert.equal(run([]).changes, false);
  assert.equal(run(session(3, 40, [10]), {}, routine(), { ...loaded, type: 'distance_duration' }).changes, false);
});

test('reports RPE as missing and ignores warm-ups', () => {
  const p = run([...session(3, 40, [8, 8, 8]), ...session(3, 90, [1], { set_type: 'warmup' })]);
  assert.equal(p.proposed.weight_kg, 40);
  assert.ok(p.limits.some((l) => l.includes('No RPE')));
  assert.equal(toSessions(session(3, 90, [1], { set_type: 'warmup' })).length, 0);
});

test('bodyweight and timed exercises progress without a weight', () => {
  const reps = run(session(3, null, [8, 8, 7]), {}, routine(null, 6), { ...loaded, type: 'reps_only' });
  assert.equal(reps.proposed.reps, 8);
  const plank = run(session(3, null, [0], { reps: null, duration_seconds: 60 }), {},
    routine(null, 8, { reps: null, duration_seconds: 60, rep_range: null }), { ...loaded, type: 'duration' });
  assert.equal(plank.proposed.duration_seconds, 65);
});

test('never lowers a bodyweight target the routine already sets higher', () => {
  const p = run(session(3, null, [20, 18]), {}, routine(null, 15), { ...loaded, type: 'reps_only' });
  assert.equal(p.changes, false);
});

test('prefers logged weights as the step', () => {
  assert.deepEqual(stepWeight(40, 1, [36, 44]), { weight: 44, assumed: false });
  assert.deepEqual(stepWeight(40, 1, [40.2, 80]), { weight: 42.5, assumed: true });
});
