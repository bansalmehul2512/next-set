// Which connectors are switched on, from environment variables.
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { HevyCredentials } from './accounts.ts';
import { appleSource } from './apple.ts';
import type { Credentials } from './oauth.ts';
import { ouraSource, whoopSource, type Source } from './recovery.ts';

export const dataDir = process.env.DATA_DIR ? pathToFileURL(`${process.env.DATA_DIR}/`) : new URL('../data/', import.meta.url);

export function credentials(name: 'whoop' | 'oura', env = process.env): Credentials | null {
  const prefix = name.toUpperCase();
  const clientId = env[`${prefix}_CLIENT_ID`];
  const clientSecret = env[`${prefix}_CLIENT_SECRET`];
  const redirectUri = env[`${prefix}_REDIRECT_URI`];
  if (!clientId || !clientSecret || !redirectUri) return null;
  const tokenFile = env[`${prefix}_TOKEN_FILE`] || fileURLToPath(new URL(`${name}_tokens.json`, dataDir));
  return { clientId, clientSecret, redirectUri, tokenFile };
}

export function sources(env = process.env): Source[] {
  const list: Source[] = [];
  const whoop = credentials('whoop', env);
  const oura = credentials('oura', env);
  if (whoop && existsSync(whoop.tokenFile)) list.push(whoopSource(whoop));
  if (oura && existsSync(oura.tokenFile)) list.push(ouraSource(oura));
  if (env.APPLE_HEALTH_DIR) list.push(appleSource(env.APPLE_HEALTH_DIR));
  return list;
}

/** On the internet. Refuses to start half configured, because that would expose someone's data. */
export function publicSettings(env = process.env): { origin: string } | null {
  if (!env.PUBLIC_URL) return null;
  const url = new URL(env.PUBLIC_URL);
  if (url.protocol !== 'https:') throw new Error('PUBLIC_URL must start with https://');
  // With an API key instead of sign-in, every visitor would be using the owner's account.
  const missing = ['HEVY_CLIENT_ID', 'HEVY_CLIENT_SECRET', 'DATA_KEY', 'CONTACT', 'HOSTING'].filter((name) => !env[name]);
  if (missing.length) throw new Error(`A public server also needs: ${missing.join(', ')}`);
  return { origin: url.origin };
}

/** Set both to switch from your own API key to "Connect Hevy" sign-in. */
export function hevyCredentials(port: number, env = process.env): HevyCredentials | null {
  const clientId = env.HEVY_CLIENT_ID;
  const clientSecret = env.HEVY_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, redirectUri: env.HEVY_REDIRECT_URI || `${publicSettings(env)?.origin ?? `http://localhost:${port}`}/callback/hevy` };
}
