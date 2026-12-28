// All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway } from '../src/gateway.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A fake Hevy that, like the real one, accepts each refresh token once. */
async function setup() {
  const seen: string[] = [];
  const valid = new Set<string>();
  const expired = new Set<string>();
  let issued = 0;
  const issue = (who: string) => {
    const refresh_token = `refresh-${who}-${++issued}`;
    valid.add(refresh_token);
    return { access_token: `access-${who}-${issued}`, refresh_token, user_id: `id-${who}`, username: who };
  };
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    if (url === 'https://hevy.com/api/token') {
      const body = init.body as URLSearchParams;
      if (body.get('grant_type') !== 'refresh_token') return json(issue(body.get('code')!));
      const token = body.get('refresh_token')!;
      return valid.delete(token) ? json(issue(token.split('-')[1])) : json({}, 400);
    }
    const token = (init.headers as Record<string, string>).authorization.replace('Bearer ', '');
    seen.push(token);
    return expired.has(token) ? json({}, 401) : json({ routines: [], page_count: 1 });
  }) as typeof fetch;
  const ring = { label: 'Ring', read: async () => null };
  let at = new Date('2027-01-01T00:00:00Z').getTime();
  const start = (clientSecret = 'csecret') => createGateway({
    credentials: { clientId: 'cid', clientSecret, redirectUri: 'http://localhost:4180/callback/hevy' },
    owner: 'ana', ownerSources: [ring], fetcher, now: () => new Date(at),
  });
  let gateway = start();
  const call = (path: string, init: RequestInit = {}, cookie = '') =>
    gateway(new Request(`http://localhost:4180${path}`, { ...init, headers: { cookie } }));

  async function signIn(who: string) {
    const login = await call('/login');
    const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = login.headers.getSetCookie()[0].split(';')[0];
    const back = await call(`/callback/hevy?code=${who}&state=${state}`, {}, stateCookie);
    return back.headers.getSetCookie()[0].split(';')[0];
  }
  return {
    seen, call, signIn, valid,
    expire: (token: string) => void expired.add(token),
    restart: (secret?: string) => void (gateway = start(secret)),
    wait: (hours: number) => void (at += hours * 3_600_000),
  };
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
  assert.deepEqual(seen, ['access-ana-1', 'access-ben-2']);
  assert.doesNotMatch(Buffer.from(ana.split('=')[1], 'base64url').toString('latin1') + ana, /access|refresh|id-ana/, 'the cookie is unreadable');
  const plain = `ns_session=${Buffer.from(JSON.stringify({ account: { user_id: 'id-ana' }, expires: 9e15 })).toString('base64url')}`;
  for (const forged of [plain, ana.slice(0, -3) + 'AAA', 'ns_session=x', 'ns_session=']) {
    assert.ok((await (await call('/', {}, forged)).text()).includes('Connect Hevy'));
  }
});

const cookieFrom = (response: Response) => response.headers.getSetCookie().find((c) => c.startsWith('ns_session='))?.split(';')[0];

test('sign-ins survive a restart, and renewed tokens reach the browser', async () => {
  const { call, signIn, expire, restart, seen } = await setup();
  const ana = await signIn('ana');
  restart();
  const first = await call('/', {}, ana);
  assert.ok((await first.text()).includes('Signed in as ana'));
  assert.equal(cookieFrom(first), undefined, 'no new cookie when nothing changed');

  expire('access-ana-1');
  const renewed = await call('/', {}, ana);
  assert.ok((await renewed.text()).includes('Signed in as ana'));
  const next = cookieFrom(renewed)!;
  // Another tab still sending the old cookie must not bring the spent tokens back.
  const oldTab = await call('/', {}, ana);
  assert.ok((await oldTab.text()).includes('Signed in as ana'));
  assert.ok(cookieFrom(oldTab));
  restart();
  assert.ok((await (await call('/', {}, next)).text()).includes('Signed in as ana'));
  assert.deepEqual(seen.slice(-2), ['access-ana-2', 'access-ana-2']);
});

test('a spent sign-in ends cleanly instead of looping, and a newer one still works', async () => {
  const { call, signIn, expire, restart } = await setup();
  const old = await signIn('ana');
  expire('access-ana-1');
  const next = cookieFrom(await call('/', {}, old))!;
  restart();
  const refused = await call('/', {}, old);
  assert.equal(refused.status, 401);
  assert.equal(cookieFrom(refused), 'ns_session=');
  assert.ok((await refused.text()).includes('Connect Hevy again'));
  assert.ok((await (await call('/', {}, next)).text()).includes('Signed in as ana'));
});

test('sessions end after 30 days or when the client secret is rotated, and idle people leave memory', async () => {
  const { call, signIn, restart, wait, seen } = await setup();
  const ana = await signIn('ana');
  await call('/', {}, ana);
  wait(24 * 29);
  assert.ok((await (await call('/', {}, ana)).text()).includes('Signed in as ana'), 'dropped from memory, restored from the cookie');
  wait(24 * 2);
  assert.ok((await (await call('/', {}, ana)).text()).includes('Connect Hevy'));
  const ben = await signIn('ben');
  restart('rotated');
  const asked = seen.length;
  assert.ok((await (await call('/', {}, ben)).text()).includes('Connect Hevy'));
  assert.equal(seen.length, asked);
});

test('disconnecting needs the page token and clears the browser', async () => {
  const { call, signIn, restart } = await setup();
  const ana = await signIn('ana');
  const home = await (await call('/', {}, ana)).text();
  const csrf = home.match(/name="csrf" value="([^"]*)"/)![1];
  restart(); // the page was opened before the server went to sleep
  const post = (token: string) => call('/disconnect', { method: 'POST', body: new URLSearchParams({ csrf: token }) }, ana);
  assert.equal((await post('wrong')).status, 403);
  const done = await post(csrf);
  assert.equal(done.status, 200);
  assert.equal(cookieFrom(done), 'ns_session=');
  const cookie = done.headers.getSetCookie()[0];
  assert.match(cookie, /Max-Age=0/);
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
