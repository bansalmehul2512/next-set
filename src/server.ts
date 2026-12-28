// Starts Next Set: on this computer only, or on the internet when PUBLIC_URL is set.
import { fileURLToPath } from 'node:url';
import { fileBackups } from './accounts.ts';
import { createApp } from './app.ts';
import { dataDir, hevyCredentials, publicSettings, sources } from './config.ts';
import { createGateway } from './gateway.ts';
import { hevyClient } from './hevy.ts';
import { httpServer } from './http.ts';
import { parseKey } from './vault.ts';

const port = Number(process.env.PORT ?? 4180);
const dir = fileURLToPath(dataDir);
const live = publicSettings();
const connected = sources();
console.log(`Recovery sources: ${connected.map((s) => s.label).join(', ') || 'none'}`);

function build() {
  const credentials = hevyCredentials(port);
  if (credentials) {
    console.log('Hevy sign-in is on');
    const gateway = createGateway({
      credentials,
      dataDir: dir,
      owner: process.env.HEVY_OWNER,
      ownerSources: connected,
      contact: process.env.CONTACT,
      hosting: process.env.HOSTING,
      key: process.env.DATA_KEY ? parseKey(process.env.DATA_KEY) : undefined,
    });
    const sweep = () => gateway.sweep().catch((error) => console.error('Clean-up failed:', error.message));
    sweep();
    setInterval(sweep, 86_400_000).unref();
    return gateway.handle;
  }
  const apiKey = process.env.HEVY_API_KEY;
  if (!apiKey) throw new Error('Set HEVY_API_KEY, or HEVY_CLIENT_ID and HEVY_CLIENT_SECRET (see .env.example)');
  return createApp(hevyClient({ apiKey }), fileBackups(dir), undefined, connected);
}

const local = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
const server = httpServer(build(), live ? [live.origin] : local);
server.listen(port, live ? '0.0.0.0' : '127.0.0.1', () => console.log(`Next Set running at ${live?.origin ?? local[0]}`));

// Finish what is in progress before stopping: a Hevy sign-in being renewed must reach the disk.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close());
