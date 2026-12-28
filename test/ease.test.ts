// All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { findRamp, keepSets, readChoice } from '../src/ease.ts';
import { propose, toSessions } from '../src/engine.ts';
import { hevyClient, type Hevy } from '../src/hevy.ts';
import type { HistorySet, Routine, RoutineSet } from '../src/types.ts';

const NOW = new Date('2027-01-31T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const ms = (days: number) => Date.parse(ago(days));

test('a break of 22 days or more starts a ramp that steps back up and then ends', () => {
  assert.equal(findRamp([ago(21), ago(23)], null, NOW), null);
  assert.equal(findRamp([], null, NOW), null, 'a new account has had no break');

  const steps = [[ago(25)], [ago(3), ago(28)], [ago(1), ago(3), ago(28)]].map((lifts) => findRamp(lifts.reverse(), null, NOW)!);
  assert.deepEqual(steps.map((r) => [r.step, r.length, r.daysOff, Math.round(r.weight * 100), Math.round(r.sets * 100)]), [
    [1, 3, 25, 80, 50],
    [2, 3, 25, 87, 67],
    [3, 3, 25, 93, 83],
  ]);
  assert.equal(findRamp([ago(1), ago(2), ago(3), ago(28)], null, NOW), null);
  assert.equal(Math.round(findRamp([ago(90)], null, NOW)!.weight * 100), 70, 'starts lighter after more than 60 days');
});

test('a choice changes the length, stops it or starts one by hand, until the next break', () => {
  const lifts = [ago(2), ago(30)];
  assert.equal(findRamp(lifts, { length: 4, from: ms(30) }, NOW)!.step, 2, 'changing the length keeps the place');
  assert.equal(findRamp(lifts, { length: 0, from: ms(30) }, NOW), null);
  assert.equal(findRamp(lifts, { length: 0, from: ms(200) }, NOW)!.step, 2, 'an old choice does not cover a new break');

  const byHand = findRamp([ago(1), ago(6), ago(8)], { length: 2, from: ms(5) }, NOW)!;
  assert.deepEqual([byHand.step, byHand.daysOff], [2, 5]);
  assert.equal(findRamp([ago(1), ago(2), ago(6)], { length: 2, from: ms(5) }, NOW), null);

  assert.deepEqual(readChoice('3.1700000000000'), { length: 3, from: 1_700_000_000_000 });
  for (const bad of ['', '9.1', '3.', '3.x', '3.1; a=b', 'null.null']) assert.equal(readChoice(bad), null, bad);
});

test('sets come down but never to nothing', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => keepSets(n, 0.5)), [1, 1, 2, 2, 3]);
  assert.equal(keepSets(3, 1 - 0.5 * (2 / 3)), 2, 'no rounding error pushes this to 3');
});

test('runs do not hide a break from lifting', async () => {
  const workout = (start_time: string, reps: number | null) => ({ start_time, exercises: [{ sets: [{ reps }] }] });
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    const workouts = url.includes('page=1&') ? [workout('run', null), workout('a', 8)] : [workout('b', 5)];
    return new Response(JSON.stringify({ workouts, page_count: 2 }));
  }) as unknown as typeof fetch;
  assert.deepEqual(await hevyClient({ apiKey: 'k' }, fetcher).lifts(), ['a', 'b']);
  assert.equal(asked.length, 2);
});

const plan = (type: RoutineSet['type'], weight_kg: number | null): RoutineSet =>
  ({ type, weight_kg, reps: 8, distance_meters: null, duration_seconds: null, custom_metric: null, rep_range: { start: 6, end: 10 } });
const did = (days: number, weight_kg: number | null, title = 'Push', reps = 10): HistorySet[] =>
  [1, 2, 3].map(() => ({ workout_id: `w${days}`, workout_title: title, workout_start_time: ago(days), weight_kg, reps, duration_seconds: null, rpe: null, set_type: 'normal' }));
const EASED = 'Next Set today: Push · easing in 1 of 3';

test('easing-in workouts are not read as getting weaker', () => {
  const exercise = { title: 'Press', exercise_template_id: 'a', superset_id: null, rest_seconds: 60, notes: null, sets: [plan('normal', 60)] };
  const template = { id: 'a', title: 'Press', type: 'weight_reps' };
  const history = [...did(2, 56, EASED.replace('1 of', '3 of')), ...did(70, 60), ...did(75, 60), ...did(80, 60)];
  assert.deepEqual(toSessions(history).map((s) => s.sets[0].weight_kg), [60, 60, 60]);
  const back = propose(exercise, template, history, { now: NOW });
  assert.deepEqual([back.action, back.proposed.weight_kg, back.confidence], ['hold', 60, 'low']);
  assert.ok(back.reason.includes('just eased back in'));
  assert.equal(propose(exercise, template, did(70, 60), { now: NOW }).action, 'reduce', 'without easing in, a long break still means lighter');
  assert.equal(propose(exercise, template, [...did(1, 60), ...did(2, 56, EASED), ...did(9, 60)], { now: NOW }).action, 'increase', 'normal again after one normal workout');
  assert.equal(toSessions(did(2, 40, EASED)).length, 1, 'counted when there is nothing else');
});

function setup(lifts: string[], histories: Record<string, HistorySet[]>) {
  const exercise = (id: string, sets: RoutineSet[]) => ({ title: id, exercise_template_id: id, superset_id: 0, rest_seconds: 60, notes: 'keep me', sets });
  const routine: Routine = {
    id: 'r1', title: 'Push', folder_id: 1, updated_at: '2027-01-01T00:00:00Z',
    exercises: [
      exercise('press', [plan('warmup', 50), plan('normal', 60), plan('normal', 60), plan('failure', 60), plan('dropset', 40)]),
      exercise('assisted', [plan('normal', 20), plan('normal', 20)]),
      exercise('new', [plan('normal', 30), plan('normal', 30)]),
      exercise('situp', [plan('normal', null), plan('normal', null)]),
    ],
  };
  const types: Record<string, string> = { assisted: 'bodyweight_assisted', situp: 'reps_only' };
  const writes: any[] = [];
  const hevy: Hevy = {
    routines: async () => [routine],
    routine: async () => structuredClone(routine),
    template: async (id) => ({ id, title: id, type: types[id] ?? 'weight_reps' }),
    history: async (id) => histories[id] ?? [],
    lifts: async () => lifts,
    updateRoutine: async (_id, body) => void writes.push(body),
    createRoutine: async (body) => void writes.push(body),
  };
  const app = createApp(hevy, () => NOW);
  const get = (path = '/routines/r1', cookie = '') => app(new Request(`http://x${path}`, { headers: { cookie } }));
  const hidden = (page: string, name: string) => page.match(new RegExp(`name="${name}" value="([^"]*)"`))![1];
  const save = (page: string, today: string, cookie = '') =>
    app(new Request('http://x/routines/r1/today', {
      method: 'POST', headers: { cookie },
      body: new URLSearchParams({ csrf: hidden(page, 'csrf'), fingerprint: hidden(page, 'fingerprint'), today }),
    }));
  return { hevy, app, writes, get, save, routine };
}

test('after a break the page starts on easing in and saves lighter weights with fewer sets', async () => {
  const { get, save, writes } = setup([ago(25)], { press: did(25, 60), assisted: did(25, 20), situp: did(25, null) });
  const page = await (await get()).text();
  assert.ok(page.includes('workout 1 of 3') && page.includes('You had 25 days without lifting.'));
  assert.ok(page.includes('value="ease" checked'));
  assert.equal(writes.length, 0);

  assert.equal((await save(page, 'ease')).status, 200);
  const saved = writes[0].routine;
  assert.equal(saved.title, EASED);
  const sets = (i: number) => saved.exercises[i].sets.map((s: RoutineSet) => [s.type, s.weight_kg]);
  assert.deepEqual(sets(0), [['warmup', 48], ['normal', 48], ['normal', 48]], '80% of 60, warm-up no heavier, no drop or failure sets');
  assert.deepEqual(sets(1), [['normal', 20]], 'less weight would make an assisted exercise harder');
  assert.deepEqual(sets(2), [['normal', 30]], 'never logged, so only fewer sets');
  assert.deepEqual(sets(3), [['normal', null]]);
  assert.ok(saved.exercises[0].notes.endsWith('keep me'));
});

test('later steps go by the weight from before the break', async () => {
  const { get, save, writes } = setup([ago(2), ago(27)], { press: [...did(2, 48, 'Something else'), ...did(27, 60)] });
  await save(await (await get()).text(), 'ease');
  assert.equal(writes[0].routine.title, EASED.replace('1 of', '2 of'));
  assert.equal(writes[0].routine.exercises[0].sets.at(-1).weight_kg, 52);
});

test('easing in is never heavier than a full day', async () => {
  // Trains regularly, but has not done this exercise for 80 days, so a full day already uses 54 instead of 60.
  const { get, save, writes } = setup([ago(1), ago(2), ago(8)], { press: did(80, 60) });
  const cookie = `ns_ease=3.${ms(5)}`;
  const page = await (await get('/routines/r1', cookie)).text();
  assert.ok(page.includes('workout 3 of 3') && page.includes('about 90% of the 60 kg'));
  for (const day of ['ease', 'full']) await save(page, day, cookie);
  assert.deepEqual(writes.map((w) => w.routine.exercises[0].sets[1].weight_kg), [54, 54]);
});

test('easing in is offered by hand, can be stopped, and cannot be saved when it is not on', async () => {
  const { hevy, get, save, writes } = setup([ago(2)], { press: did(2, 60) });
  const page = await (await get()).text();
  assert.ok(!page.includes('value="ease"') && page.includes('Been ill or away?'));
  assert.equal((await save(page, 'ease')).status, 400);

  const link = page.match(/href="(\/ease[^"]*)"/)![1].replaceAll('&amp;', '&');
  const chosen = await get(link);
  assert.equal(chosen.headers.get('location'), '/routines/r1');
  const cookie = chosen.headers.getSetCookie()[0].split(';')[0];
  const eased = await (await get('/routines/r1', cookie)).text();
  assert.ok(eased.includes('workout 1 of 3') && !eased.includes('days without lifting'));
  assert.equal((await save(eased, 'ease')).status, 409, 'the choice changed since the page was opened');
  assert.equal((await save(eased, 'ease', cookie)).status, 200);
  assert.equal(writes.length, 1);

  const stop = eased.match(/href="(\/ease\?length=0[^"]*)"/)![1].replaceAll('&amp;', '&');
  const stopped = (await get(stop)).headers.getSetCookie()[0].split(';')[0];
  assert.ok(!(await (await get('/routines/r1', stopped)).text()).includes('value="ease"'));

  assert.equal((await get(`/ease?length=3&from=${ms(1)}&back=//evil.example`)).headers.get('location'), '/');
  assert.equal((await get('/ease?length=7&from=1')).status, 404);
  assert.equal((await get(`/ease?length=3&from=${ms(-1)}`)).status, 404);

  hevy.lifts = async () => { throw new Error('down'); };
  assert.equal((await get()).status, 200, 'the page works without it');
});

test('a minimum day from a wearable still wins', async () => {
  const { hevy } = setup([ago(25)], { press: did(25, 60) });
  const low = { label: 'Ring', read: async () => ({ day: '2027-01-31', level: 'minimum' as const, summary: 'readiness 40' }) };
  const page = await (await createApp(hevy, () => NOW, [low])(new Request('http://x/routines/r1'))).text();
  assert.ok(page.includes('value="minimum" checked') && page.includes('value="ease">'));
});
