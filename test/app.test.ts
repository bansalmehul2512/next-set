// Runs the approve and undo flow against a fake Hevy. All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import type { Hevy } from '../src/hevy.ts';
import type { HistorySet, Routine } from '../src/types.ts';

const NOW = new Date('2027-01-10T12:00:00Z');

function setup() {
  const exercise = (title: string, id: string, superset: number | null) => ({
    title, exercise_template_id: id, superset_id: superset, rest_seconds: 60, notes: 'keep me',
    sets: [
      { type: 'warmup' as const, weight_kg: 20, reps: 12, distance_meters: null, duration_seconds: null, custom_metric: null },
      { type: 'normal' as const, weight_kg: 40, reps: 8, distance_meters: null, duration_seconds: null, custom_metric: null, rep_range: { start: 6, end: 10 } },
    ],
  });
  const routine: Routine = {
    id: 'r1', title: 'Push <b>', folder_id: 1, updated_at: '2027-01-01T00:00:00Z',
    exercises: [exercise('Press', 'a', 0), exercise('Fly', 'b', 0)],
  };
  const history: HistorySet[] = [1, 2].map(() => ({
    workout_id: 'w', workout_start_time: '2027-01-08T12:00:00Z', weight_kg: 40, reps: 10,
    duration_seconds: null, rpe: null, set_type: 'normal',
  }));
  const writes: any[] = [];
  const hevy: Hevy = {
    routines: async () => [routine],
    routine: async () => structuredClone(routine),
    template: async (id) => ({ id, title: id, type: 'weight_reps' }),
    history: async () => history,
    lifts: async () => ['2027-01-08T12:00:00Z'],
    updateRoutine: async (_id, body) => void writes.push(body),
    createRoutine: async (body) => void writes.push(body),
  };
  const app = createApp(hevy, () => NOW);
  const get = async () => (await app(new Request('http://x/routines/r1'))).text();
  const post = (path: string, fields: [string, string][]) =>
    app(new Request(`http://x${path}`, { method: 'POST', body: new URLSearchParams(fields) }));
  const hidden = (page: string, name: string) => page.match(new RegExp(`name="${name}" value="([^"]*)"`))![1];
  return { hevy, routine, writes, get, post, hidden };
}

test('viewing writes nothing and escapes Hevy text', async () => {
  const { writes, get } = setup();
  const page = await get();
  assert.ok(page.includes('Push &lt;b&gt;'));
  assert.ok(!page.includes('Push <b>'));
  assert.equal(writes.length, 0);
});

test('approving changes only ticked working sets and keeps everything else', async () => {
  const { writes, get, post, hidden } = setup();
  const page = await get();
  const response = await post('/routines/r1/apply', [['csrf', hidden(page, 'csrf')], ['fingerprint', hidden(page, 'fingerprint')], ['feel', 'good'], ['apply', '0']]);
  assert.equal(response.status, 200);
  const [press, fly] = writes[0].routine.exercises;
  assert.deepEqual([press.sets[0].weight_kg, press.sets[1].weight_kg, press.sets[1].reps], [20, 42.5, 6]);
  assert.deepEqual([fly.sets[1].weight_kg, fly.sets[1].reps], [40, 8]);
  assert.deepEqual([press.superset_id, press.rest_seconds, press.notes], [0, 60, 'Aim: 6 reps\nkeep me']);
  assert.equal(fly.notes, 'keep me');
  assert.ok(!('notes' in writes[0].routine));

  assert.equal((await post('/routines/r1/undo', [['csrf', hidden(page, 'csrf')], ['previous', '{"title":1}']])).status, 400);
  assert.equal(writes.length, 1);
  const unescape = (text: string) => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const previous = unescape(hidden(await response.text(), 'previous'));
  const undone = await post('/routines/r1/undo', [['csrf', hidden(page, 'csrf')], ['previous', previous]]);
  assert.equal(undone.status, 200);
  assert.equal(writes[1].routine.exercises[0].sets[1].weight_kg, 40);
  assert.deepEqual([writes[1].routine.title, writes[1].routine.exercises[0].notes], ['Push <b>', 'keep me']);
});

test('refuses a bad token or a routine that changed since review', async () => {
  const { routine, writes, get, post, hidden } = setup();
  const page = await get();
  const fields: [string, string][] = [['fingerprint', hidden(page, 'fingerprint')], ['apply', '0']];
  assert.equal((await post('/routines/r1/apply', [['csrf', 'nope'], ...fields])).status, 403);
  routine.updated_at = '2027-01-09T00:00:00Z';
  assert.equal((await post('/routines/r1/apply', [['csrf', hidden(page, 'csrf')], ...fields])).status, 409);
  assert.equal(writes.length, 0);
});

test('a low wearable day holds increases, can be overridden, and a failing source is harmless', async () => {
  const { hevy } = setup();
  // Two recent sessions: enough evidence to go up on a full day.
  const once = await hevy.history('a');
  hevy.history = async () => [...once, ...once.map((h) => ({ ...h, workout_id: 'earlier', workout_start_time: '2027-01-04T12:00:00Z' }))];
  const low = { label: 'Ring', read: async () => ({ day: '2027-01-10', level: 'minimum' as const, summary: 'readiness 40' }) };
  const broken = { label: 'Strap', read: async () => { throw new Error('down'); } };
  const app = createApp(hevy, () => NOW, [low, broken]);
  const page = async () => (await app(new Request('http://x/routines/r1'))).text();

  const shown = await page();
  assert.ok(shown.includes('readiness 40 (minimum day)') && shown.includes('Strap: could not be read'));
  assert.ok(shown.includes('value="minimum" checked'), 'the wearable picks where the day starts');
  // All three days are on the page, so the person can switch. Only a full day goes up.
  const day = (name: string) => shown.match(new RegExp(`<section class="day ${name}".*?</section>`, 's'))![0];
  assert.ok(day('full').includes('42.5 kg × 6'));
  for (const easier of ['lighter', 'minimum']) {
    assert.ok(day(easier).includes('40 kg × 10') && !day(easier).includes('42.5 kg'), easier);
    assert.ok(day(easier).includes('this is an easier day'));
  }
});

test("today's version is a separate routine that is reused next time", async () => {
  const { hevy, routine, writes, get, post, hidden } = setup();
  const list = [routine];
  // A second recent session makes the evidence good enough to go up.
  const recent = await hevy.history('a');
  hevy.history = async () => [...recent, ...recent.map((h) => ({ ...h, workout_id: 'earlier', workout_start_time: '2027-01-04T12:00:00Z' }))];
  hevy.routines = async () => list;
  const page = await get();
  const fields: [string, string][] = [['csrf', hidden(page, 'csrf')], ['today', 'full'], ['fingerprint', hidden(page, 'fingerprint')], ['apply', '0']];

  assert.equal((await post('/routines/r1/today', fields)).status, 200);
  assert.equal(writes[0].routine.title, 'Next Set today: Push <b>');
  assert.equal(writes[0].routine.folder_id, null);
  assert.equal(writes[0].routine.exercises[0].sets[1].weight_kg, 42.5);

  list.push({ ...routine, id: 'today', title: writes[0].routine.title });
  const updated: string[] = [];
  hevy.updateRoutine = async (id, body) => void (updated.push(id), writes.push(body));
  await post('/routines/r1/today', fields);
  assert.deepEqual(updated, ['today']);
});

test("today's version never saves a weight far above what was last lifted, ticked or not", async () => {
  const { hevy, routine, writes, get, post, hidden } = setup();
  for (const e of routine.exercises) e.sets[1].weight_kg = 90;
  const page = await get();
  assert.ok(page.includes('2 of 2 weights in this routine are out of date.'));
  assert.equal((await post('/routines/r1/today', [['csrf', hidden(page, 'csrf')], ['fingerprint', hidden(page, 'fingerprint')]])).status, 400, 'a day has to be chosen');
  await post('/routines/r1/today', [['csrf', hidden(page, 'csrf')], ['today', 'full'], ['fingerprint', hidden(page, 'fingerprint')]]);
  // Last lifted 40 kg. One logged session is thin evidence, so it repeats 40 instead of going up.
  for (const e of writes[0].routine.exercises) {
    assert.equal(e.sets[1].weight_kg, 40);
    assert.equal(e.notes, 'Aim: 10 reps\nkeep me');
  }
  assert.ok(page.includes('40 kg × 10'), 'the page lists what will be saved');
});

test('switches to pounds and only ever returns to its own pages', async () => {
  const { hevy, writes } = setup();
  const app = createApp(hevy, () => NOW);
  const get = (path: string, cookie = '') => app(new Request(`http://x${path}`, { headers: { cookie } }));
  const change = await get('/unit?to=lb&back=/routines/r1');
  assert.equal(change.headers.get('location'), '/routines/r1');
  assert.equal((await get('/unit?to=lb&back=//evil.example')).headers.get('location'), '/');

  const page = await (await get('/routines/r1/update', change.headers.getSetCookie()[0].split(';')[0])).text();
  assert.ok(page.includes('→ 93.2 lb × 6'), '88.2 lb plus a 5 lb step');
  assert.ok(!/\d kg/.test(page));
  assert.equal(writes.length, 0);
});
