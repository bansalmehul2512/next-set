// Starts Next Set: on this computer only, or on the internet when PUBLIC_URL is set.
import { createApp } from './app.ts';
import { hevyCredentials, publicSettings, sources } from './config.ts';
import { createGateway } from './gateway.ts';
import { hevyClient } from './hevy.ts';
import { httpServer } from './http.ts';

const port = Number(process.env.PORT ?? 4180);
const live = publicSettings();
const connected = sources();
console.log(`Recovery sources: ${connected.map((s) => s.label).join(', ') || 'none'}`);

function build() {
  const credentials = hevyCredentials(port);
  if (credentials) {
    console.log('Hevy sign-in is on');
    return createGateway({
      credentials,
      owner: process.env.HEVY_OWNER,
      ownerSources: connected,
      contact: process.env.CONTACT,
      hosting: process.env.HOSTING,
    });
  }
  const apiKey = process.env.HEVY_API_KEY;
  if (!apiKey) throw new Error('Set HEVY_API_KEY, or HEVY_CLIENT_ID and HEVY_CLIENT_SECRET (see .env.example)');
  return createApp(hevyClient({ apiKey }), undefined, connected);
}

const local = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
const server = httpServer(build(), live ? [live.origin] : local);
server.listen(port, live ? '0.0.0.0' : '127.0.0.1', () => console.log(`Next Set running at ${live?.origin ?? local[0]}`));

// Finish what is in progress before stopping: a renewed Hevy sign-in must reach the browser.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close());
