// What must hold once the server is reachable by anyone.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, utimes, access, writeFile, mkdir } from 'node:fs/promises';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { accountStore } from '../src/accounts.ts';
import { hevyCredentials, publicSettings } from '../src/config.ts';
import { httpServer } from '../src/http.ts';
import { parseKey, vault } from '../src/vault.ts';

const key = parseKey('ab'.repeat(32));
const temp = () => mkdtemp(join(tmpdir(), 'next-set-'));
const live = {
  PUBLIC_URL: 'https://next-set.example', HEVY_CLIENT_ID: 'id', HEVY_CLIENT_SECRET: 'secret',
  DATA_KEY: 'ab'.repeat(32), CONTACT: 'someone', HOSTING: 'a host',
};

function send(port: number, raw: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let answer = '';
    const socket = connect(port, '127.0.0.1', () => socket.write(raw));
    socket.on('data', (d) => (answer += d)).on('end', () => resolve(answer)).on('error', reject);
  });
}

test('no request can stop the server', async () => {
  const origin = 'https://next-set.example';
  const seen: string[] = [];
  const server = httpServer(async (request) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`);
    if (request.url.endsWith('/throws')) throw new Error('boom');
    return new Response('fine');
  }, [origin]);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const ask = (line: string, extra = '', body = '', host = 'next-set.example') =>
    send(port, `${line} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n${extra}\r\n${body}`).then((a) => a.split(' ')[1]);
  try {
    assert.equal(await ask('GET /', 'Content-Length: 2\r\n', 'hi'), '200', 'a GET with a body');
    assert.equal(await ask('GET http://evil.example:99999/'), '400', 'an address that cannot be parsed');
    assert.equal(await ask('TRACE /'), '400');
    assert.equal(await ask('GET /throws'), '500');
    assert.equal(await ask('POST /', 'Content-Length: 20000\r\n', 'x'.repeat(20_000)), '413');
    assert.equal(await ask('GET /', '', '', 'evil.example'), '403');
    assert.equal(await ask('POST /', 'Origin: https://evil.example\r\nContent-Length: 0\r\n'), '403');
    assert.equal(await ask('POST /', `Origin: ${origin}\r\nContent-Length: 0\r\n`), '200');
    assert.equal(await ask('GET /health', '', '', '10.0.0.1'), '200');
    await new Promise<void>((done) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write('POST / HTTP/1.1\r\nHost: next-set.example\r\nContent-Length: 50\r\n\r\npart');
        setTimeout(() => { socket.destroy(); setTimeout(done, 50); }, 50);
      });
    });
    const last = await send(port, 'HEAD / HTTP/1.1\r\nHost: next-set.example\r\nConnection: close\r\n\r\n');
    assert.match(last, /^HTTP\/1.1 200/);
    assert.match(last, /strict-transport-security/i);
    assert.equal(seen.at(-1), 'GET /');
  } finally {
    server.close();
  }
});

test('a public server refuses to start half configured', () => {
  assert.equal(publicSettings({}), null);
  assert.equal(publicSettings(live)?.origin, 'https://next-set.example');
  assert.equal(hevyCredentials(1, live)?.redirectUri, 'https://next-set.example/callback/hevy');
  assert.throws(() => publicSettings({ ...live, PUBLIC_URL: 'http://next-set.example' }), /https/);
  // An API key alone would give every visitor the owner's account.
  assert.throws(() => publicSettings({ PUBLIC_URL: live.PUBLIC_URL, HEVY_API_KEY: 'k' }), /HEVY_CLIENT_ID.*DATA_KEY/);
  assert.throws(() => parseKey('short'), /64 hex/);
});

test('sign-ins and saved routines are unreadable on disk', async () => {
  const dir = await temp();
  const reply = async () => Response.json({ user_id: 'u1', username: 'sam', access_token: 'plain-access', refresh_token: 'plain-refresh' });
  const make = (k?: Buffer) => accountStore(dir, { clientId: 'i', clientSecret: 's', redirectUri: 'https://x/cb' }, reply as typeof fetch, vault(k));
  const store = make(key);
  await store.signIn('code');
  await store.backups('u1').save({ id: 'r1', title: 'Secret legs' } as any);
  const account = await readFile(join(dir, 'users/u1/account.json'), 'utf8');
  const backup = await readFile(join(dir, 'users/u1/backups/r1.json'), 'utf8');
  assert.doesNotMatch(account + backup, /plain|sam|Secret/);
  assert.equal((await store.get('u1'))?.refresh_token, 'plain-refresh');
  assert.equal((await store.backups('u1').load('r1'))?.title, 'Secret legs');
  assert.equal(await store.get('nobody'), null);
  await assert.rejects(make(parseKey('cd'.repeat(32))).get('u1'));
  await assert.rejects(make().get('u1'), /DATA_KEY/);
  const raw = Buffer.from(account.slice(3), 'base64');
  raw[raw.length - 1] ^= 1;
  await writeFile(join(dir, 'users/u1/account.json'), `v1.${raw.toString('base64')}`);
  await assert.rejects(store.get('u1'), 'changed data is rejected');
});

test('accounts nobody used for a session length are deleted, recent ones kept', async () => {
  const dir = await temp();
  const store = accountStore(dir, { clientId: 'i', clientSecret: 's', redirectUri: 'https://x/cb' });
  assert.equal(await store.removeUnused(new Date()), 0, 'no folder yet');
  for (const id of ['old', 'recent', 'arriving']) await mkdir(join(dir, 'users', id), { recursive: true });
  for (const id of ['old', 'recent']) await writeFile(join(dir, 'users', id, 'account.json'), '{}');
  await utimes(join(dir, 'users/old/account.json'), new Date('2026-01-01'), new Date('2026-01-01'));
  assert.equal(await store.removeUnused(new Date('2026-06-01')), 1);
  await assert.rejects(access(join(dir, 'users/old')));
  await access(join(dir, 'users/recent'));
  await access(join(dir, 'users/arriving'));
});
