// What must hold once the server is reachable by anyone.
import assert from 'node:assert/strict';
import { connect, type AddressInfo } from 'node:net';
import { test } from 'node:test';
import { hevyCredentials, publicSettings } from '../src/config.ts';
import { httpServer } from '../src/http.ts';

const live = {
  PUBLIC_URL: 'https://next-set.example', HEVY_CLIENT_ID: 'id', HEVY_CLIENT_SECRET: 'secret',
  CONTACT: 'someone', HOSTING: 'a host',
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
    assert.equal(await ask('POST /', 'Content-Length: 300000\r\n', 'x'.repeat(300_000)), '413');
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
  assert.throws(() => publicSettings({ PUBLIC_URL: live.PUBLIC_URL, HEVY_API_KEY: 'k' }), /HEVY_CLIENT_ID.*CONTACT/);
  const { PUBLIC_URL, ...rest } = live;
  assert.equal(publicSettings({ ...rest, RENDER_EXTERNAL_URL: 'https://a.onrender.com' })?.origin, 'https://a.onrender.com');
});
