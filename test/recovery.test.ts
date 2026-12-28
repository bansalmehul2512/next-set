// All data here is made up.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appleSource } from '../src/apple.ts';
import { localDay, ouraSource, whoopSource } from '../src/recovery.ts';

const NOW = new Date(2027, 0, 10, 12);

async function credentials() {
  const tokenFile = join(await mkdtemp(join(tmpdir(), 'ns-')), 'tokens.json');
  await writeFile(tokenFile, JSON.stringify({ access_token: 'old', refresh_token: 'r1' }));
  return { clientId: 'id', clientSecret: 'secret', redirectUri: 'https://example.test', tokenFile };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('Whoop refreshes an expired token, saves the new one and reads recovery', async () => {
  const c = await credentials();
  let refreshes = 0;
  const fetcher = (async (url: string, init: RequestInit) => {
    if (url.includes('/token')) {
      refreshes++;
      assert.equal((init.body as URLSearchParams).get('refresh_token'), 'r1');
      return json({ access_token: 'new', refresh_token: 'r2' });
    }
    if ((init.headers as Record<string, string>).authorization !== 'Bearer new') return json({}, 401);
    return json({ records: [{ score_state: 'SCORED', created_at: NOW.toISOString(), score: { recovery_score: 21, user_calibrating: false } }] });
  }) as typeof fetch;
  const source = whoopSource(c, fetcher);
  const [a, b] = await Promise.all([source.read(NOW), source.read(NOW)]);
  assert.equal(a?.level, 'minimum');
  assert.equal(b?.summary, 'recovery 21%');
  assert.equal(refreshes, 1);
  assert.equal(JSON.parse(await readFile(c.tokenFile, 'utf8')).refresh_token, 'r2');
});

test('Oura ignores old scores', async () => {
  const c = await credentials();
  const answer = (day: string, score: number) => ouraSource(c, (async () => json({ data: [{ day, score }] })) as typeof fetch).read(NOW);
  assert.equal((await answer(localDay(NOW), 55))?.level, 'minimum');
  assert.equal((await answer(localDay(NOW), 65))?.level, 'lighter');
  assert.equal((await answer(localDay(NOW, -1), 80))?.level, 'full');
  assert.equal(await answer(localDay(NOW, -5), 10), null);
});

test('Apple export and daily files are compared with your own baseline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ns-'));
  const record = (type: string, day: string, value: string, start = '07:00:00', end = start) =>
    ` <Record type="${type}" sourceName="Watch" startDate="${day} ${start} +0000" endDate="${day} ${end} +0000" value="${value}"/>`;
  const lines: string[] = [];
  for (let i = 1; i <= 20; i++) {
    const day = localDay(NOW, -i);
    lines.push(
      record('HKQuantityTypeIdentifierHeartRateVariabilitySDNN', day, String(60 + (i % 3))),
      record('HKQuantityTypeIdentifierRestingHeartRate', day, String(54 + (i % 2))),
      record('HKCategoryTypeIdentifierSleepAnalysis', day, 'HKCategoryValueSleepAnalysisAsleepCore', '00:00:00', '07:00:00'),
      // A second app logging part of the same night must not count twice.
      record('HKCategoryTypeIdentifierSleepAnalysis', day, 'HKCategoryValueSleepAnalysisAsleepREM', '05:00:00', '07:00:00'),
      record('HKCategoryTypeIdentifierSleepAnalysis', day, 'HKCategoryValueSleepAnalysisInBed', '00:00:00', '09:00:00'),
    );
  }
  await writeFile(join(dir, 'export.xml'), `<HealthData>\n${lines.join('\n')}\n</HealthData>\n`);
  const today = join(dir, `${localDay(NOW)}.json`);
  const source = appleSource(dir);

  await writeFile(today, JSON.stringify({ hrv_ms: 40, resting_hr: 62, sleep_hours: 7 }));
  const bad = await source.read(NOW);
  assert.equal(bad?.level, 'minimum');
  assert.match(bad!.summary, /sleep 7 h \(usual 7\)/);

  await writeFile(today, JSON.stringify({ hrv_ms: 40, resting_hr: 55, sleep_hours: 7 }));
  assert.equal((await source.read(NOW))?.level, 'lighter', 'one worse signal trims a set');
});
