// OAuth for Whoop and Oura. Both issue single-use refresh tokens, so a new one
// is saved before it is used and only one refresh runs at a time.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface Provider {
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  refreshExtra?: Record<string, string>;
}

export interface Credentials {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  tokenFile: string;
}

export const WHOOP: Provider = {
  label: 'Whoop',
  authorizeUrl: 'https://api.prod.whoop.com/oauth/oauth2/auth',
  tokenUrl: 'https://api.prod.whoop.com/oauth/oauth2/token',
  scope: 'read:recovery offline',
  refreshExtra: { scope: 'offline' },
};

export const OURA: Provider = {
  label: 'Oura',
  authorizeUrl: 'https://cloud.ouraring.com/oauth/authorize',
  tokenUrl: 'https://api.ouraring.com/oauth/token',
  scope: 'daily',
};

const AGENT = 'next-set/0.1';

export function authorizeLink(provider: Provider, c: Credentials, state: string): string {
  const url = new URL(provider.authorizeUrl);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    scope: provider.scope,
    state,
  }).toString();
  return url.href;
}

interface Tokens {
  access_token: string;
  refresh_token: string;
}

async function save(file: string, tokens: Tokens) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(tokens), { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}

const load = async (file: string): Promise<Tokens> => JSON.parse(await readFile(file, 'utf8'));

async function requestTokens(
  provider: Provider,
  c: Credentials,
  params: Record<string, string>,
  fetcher: typeof fetch,
): Promise<Tokens> {
  const response = await fetcher(provider.tokenUrl, {
    method: 'POST',
    headers: { 'user-agent': AGENT },
    body: new URLSearchParams({ ...params, client_id: c.clientId, client_secret: c.clientSecret }),
    signal: AbortSignal.timeout(15_000),
  });
  // The body is left out of the error on purpose: it can echo credentials.
  if (!response.ok) throw new Error(`${provider.label} refused the sign-in (${response.status}). Connect it again.`);
  const tokens = (await response.json()) as Tokens;
  await save(c.tokenFile, tokens);
  return tokens;
}

export const exchangeCode = (provider: Provider, c: Credentials, code: string, fetcher: typeof fetch = fetch) =>
  requestTokens(provider, c, { grant_type: 'authorization_code', code, redirect_uri: c.redirectUri }, fetcher);

/** Returns a GET function that signs requests and refreshes once when the access token has expired. */
export function signedGet(provider: Provider, c: Credentials, fetcher: typeof fetch = fetch) {
  let refreshing: Promise<Tokens> | null = null;

  async function refresh(expired: string): Promise<Tokens> {
    const stored = await load(c.tokenFile);
    // Another program sharing this file may already have refreshed it.
    if (stored.access_token !== expired) return stored;
    return requestTokens(
      provider,
      c,
      { grant_type: 'refresh_token', refresh_token: stored.refresh_token, ...provider.refreshExtra },
      fetcher,
    );
  }

  return async function get(url: string): Promise<any> {
    const call = (token: string) =>
      fetcher(url, {
        headers: { authorization: `Bearer ${token}`, 'user-agent': AGENT },
        signal: AbortSignal.timeout(15_000),
      });
    let { access_token } = await load(c.tokenFile);
    let response = await call(access_token);
    if (response.status === 401) {
      refreshing ??= refresh(access_token).finally(() => (refreshing = null));
      ({ access_token } = await refreshing);
      response = await call(access_token);
    }
    if (!response.ok) throw new Error(`${provider.label} answered ${response.status}`);
    return response.json();
  };
}
