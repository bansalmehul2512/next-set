// One-time sign-in for Whoop or Oura.
//   npm run connect -- whoop                      prints the sign-in link
//   npm run connect -- whoop "<redirected URL>"   finishes, after you approve
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { credentials, dataDir } from './config.ts';
import { OURA, WHOOP, authorizeLink, exchangeCode } from './oauth.ts';

const [name, redirected] = process.argv.slice(2);
if (name !== 'whoop' && name !== 'oura') {
  console.error('Usage: npm run connect -- whoop|oura ["<redirected URL>"]');
  process.exit(1);
}
const provider = name === 'whoop' ? WHOOP : OURA;
const c = credentials(name);
if (!c) {
  const p = name.toUpperCase();
  console.error(`Set ${p}_CLIENT_ID, ${p}_CLIENT_SECRET and ${p}_REDIRECT_URI in .env first.`);
  process.exit(1);
}
const stateFile = new URL(`${name}_state`, dataDir);

if (!redirected) {
  const state = randomBytes(16).toString('hex');
  await mkdir(dataDir, { recursive: true });
  await writeFile(stateFile, state, { mode: 0o600 });
  console.log(`Open this, approve, then run the command again with the address you land on:\n\n${authorizeLink(provider, c, state)}`);
} else {
  const url = new URL(redirected);
  if (url.searchParams.get('state') !== (await readFile(stateFile, 'utf8'))) {
    throw new Error('That address does not belong to the last sign-in link. Start again.');
  }
  const code = url.searchParams.get('code');
  if (!code) throw new Error('There is no code in that address.');
  await exchangeCode(provider, c, code);
  console.log(`${provider.label} connected. Restart Next Set.`);
}
