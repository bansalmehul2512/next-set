// Turns Node's HTTP requests into the web-standard ones the app handles.
// Nothing a visitor sends may stop the server, so every failure ends in a response.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

const MAX_BODY = 200_000; // undo sends a whole routine back

export function httpServer(app: (request: Request) => Promise<Response>, origins: string[]) {
  const allowed = new Map(origins.map((origin) => [new URL(origin).host, origin]));

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Host checks by the hosting provider use an internal address.
    if (req.url === '/health') return void res.writeHead(200).end('ok');
    const self = allowed.get(req.headers.host ?? '');
    const origin = req.headers.origin;
    // Refuse other host names (DNS rebinding) and cross-site form posts.
    if (!self || (req.method === 'POST' && origin && origin !== self)) return void res.writeHead(403).end('Forbidden');

    if (!req.url?.startsWith('/')) return void res.writeHead(400).end('Bad request');

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) return void res.writeHead(413, { connection: 'close' }).end('Too large');
      chunks.push(chunk);
    }
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    let request: Request;
    try {
      request = new Request(self + req.url, {
        method,
        headers: { 'content-type': req.headers['content-type'] ?? '', cookie: req.headers.cookie ?? '' },
        body: method !== 'GET' && size ? Buffer.concat(chunks) : undefined,
      });
    } catch {
      return void res.writeHead(400).end('Bad request');
    }
    const response = await app(request);
    const cookies = response.headers.getSetCookie();
    res.writeHead(response.status, {
      ...Object.fromEntries(response.headers),
      'x-content-type-options': 'nosniff',
      ...(self.startsWith('https:') ? { 'strict-transport-security': 'max-age=31536000' } : {}),
      ...(cookies.length ? { 'set-cookie': cookies } : {}),
    });
    res.end(await response.text());
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error('Request failed:', error instanceof Error ? error.message : error);
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end('Something went wrong');
    });
  });
  server.requestTimeout = 30_000;
  return server;
}
