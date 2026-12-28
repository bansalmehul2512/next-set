// All data here is made up.
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createGateway } from '../src/gateway.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), 'ns-'));
  const seen: string[] = [];
  let expired = '';
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    if (url === 'https://hevy.com/api/token') {
      const body = init.body as URLSearchParams;
      if (body.get('grant_type') === 'refresh_token') return json({ access_token: 'renewed', refresh_token: 'r2' });
      const who = body.get('code')!;
      return json({ access_token: `access-${who}`, refresh_token: 'r1', user_id: `id-${who}`, username: who });
    }
    const token = (init.headers as Record<string, string>).authorization;
    seen.push(token);
    if (token === expired) return json({}, 401);
    return json({ routines: [], page_count: 1 });
  }) as typeof fetch;
  const ring = { label: 'Ring', read: async () => null };
  const { handle: gateway } = createGateway({
    credentials: { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'http://localhost:4180/callback/hevy' },
    dataDir, owner: 'ana', ownerSources: [ring], fetcher,
  });
  const call = (path: string, init: RequestInit = {}, cookie = '') =>
    gateway(new Request(`http://localhost:4180${path}`, { ...init, headers: { cookie } }));

  async function signIn(who: string) {
    const login = await call('/login');
    const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = login.headers.getSetCookie()[0].split(';')[0];
    const back = await call(`/callback/hevy?code=${who}&state=${state}`, {}, stateCookie);
    return back.headers.getSetCookie()[0].split(';')[0];
  }
  return { dataDir, seen, call, signIn, expire: (token: string) => (expired = `Bearer ${token}`) };
}

test('sign-in needs the matching state, and each person uses only their own token', async () => {
  const { call, signIn, seen } = await setup();
  assert.ok((await (await call('/')).text()).includes('Connect Hevy'));
  assert.equal((await call('/callback/hevy?code=x&state=forged', {}, 'ns_state=other')).status, 400);
  assert.equal((await call('/routines/r1')).status, 302);

  const ana = await signIn('ana');
  const ben = await signIn('ben');
  assert.ok((await (await call('/', {}, ana)).text()).includes('Signed in as ana'));
  assert.ok((await (await call('/', {}, ben)).text()).includes('Signed in as ben'));
  assert.deepEqual(seen, ['Bearer access-ana', 'Bearer access-ben']);
  const forged = ben.replace('id-ben', 'id-ana');
  assert.ok((await (await call('/', {}, forged)).text()).includes('Connect Hevy'));
});

test('an expired token is renewed and saved, and disconnecting deletes the account', async () => {
  const { call, signIn, expire, dataDir } = await setup();
  const ana = await signIn('ana');
  expire('access-ana');
  const home = await (await call('/', {}, ana)).text();
  assert.ok(home.includes('Signed in as ana'));
  const file = join(dataDir, 'users', 'id-ana', 'account.json');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).refresh_token, 'r2');

  const csrf = home.match(/name="csrf" value="([^"]*)"/)![1];
  const post = (token: string) => call('/disconnect', { method: 'POST', body: new URLSearchParams({ csrf: token }) }, ana);
  assert.equal((await post('wrong')).status, 403);
  assert.equal((await post(csrf)).status, 200);
  await assert.rejects(readFile(file));
  assert.ok((await (await call('/', {}, ana)).text()).includes('Connect Hevy'));
});

test('a second tab keeps the first one valid, and an old approval page is harmless once signed in', async () => {
  const { call, signIn } = await setup();
  const first = await call('/login');
  const pending = first.headers.getSetCookie()[0].split(';')[0];
  const second = await call('/login', {}, pending);
  assert.equal(second.headers.get('location'), first.headers.get('location'));

  const ana = await signIn('ana');
  const stale = await call('/callback/hevy?code=ana&state=old', {}, ana);
  assert.equal(stale.status, 302);
  assert.equal(stale.headers.get('location'), '/');
});
