// Hevy sign-ins, held in memory only. Each person's browser keeps an encrypted
// copy, so a restarted server picks up where it left off without a database.
import type { Credentials } from './oauth.ts';

export type HevyCredentials = Omit<Credentials, 'tokenFile'>;

export interface Account {
  user_id: string;
  username: string;
  access_token: string;
  refresh_token: string;
  /** When these tokens were issued. Refresh tokens work once, so only the newest copy is any good. */
  renewed: number;
}

const TOKEN_URL = 'https://hevy.com/api/token';

export function authorizeUrl(c: HevyCredentials, state: string): string {
  const query = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, state });
  return `https://hevy.com/oauth/authorize?${query}`;
}

export function accountStore(c: HevyCredentials, fetcher: typeof fetch = fetch, now: () => Date = () => new Date()) {
  const accounts = new Map<string, Account>();
  const refreshing = new Map<string, Promise<Account>>();

  /** Takes the browser's copy, unless this server already has a newer one. */
  function restore(account: Account) {
    const known = accounts.get(account.user_id);
    if (!known || account.renewed > known.renewed) accounts.set(account.user_id, account);
  }

  const request = (params: Record<string, string>) =>
    fetcher(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({ ...params, client_id: c.clientId, client_secret: c.clientSecret }),
      signal: AbortSignal.timeout(15_000),
    });

  async function signIn(code: string): Promise<Account> {
    const response = await request({ grant_type: 'authorization_code', code });
    if (!response.ok) throw new Error(`Hevy refused the sign-in (${response.status})`);
    const data = (await response.json()) as Account;
    if (!data.user_id) throw new Error('Hevy did not say who signed in');
    const account = {
      user_id: data.user_id,
      username: data.username,
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      renewed: Math.max(now().getTime(), (accounts.get(data.user_id)?.renewed ?? 0) + 1),
    };
    accounts.set(account.user_id, account);
    return account;
  }

  async function refresh(account: Account): Promise<Account> {
    const response = await request({ grant_type: 'refresh_token', refresh_token: account.refresh_token });
    if (response.status === 400 || response.status === 401) {
      // Access was withdrawn or the token is spent: forget the person and let them sign in again.
      accounts.delete(account.user_id);
    }
    if (!response.ok) throw new Error(`Hevy refused to renew the sign-in (${response.status})`);
    const data = (await response.json()) as Account;
    const next = {
      ...account,
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      renewed: Math.max(now().getTime(), account.renewed + 1),
    };
    accounts.set(next.user_id, next);
    return next;
  }

  /** Current access token. Pass the one Hevy just rejected to get a new one. */
  function tokenFor(userId: string) {
    return async (rejected?: string): Promise<string> => {
      let pending = refreshing.get(userId);
      if (!pending) {
        const account = accounts.get(userId);
        if (!account) throw new Error('Not signed in');
        if (account.access_token !== rejected) return account.access_token;
        pending = refresh(account).finally(() => refreshing.delete(userId));
        refreshing.set(userId, pending);
      }
      return (await pending).access_token;
    };
  }

  return {
    get: (userId: string) => accounts.get(userId),
    remove: (userId: string) => void accounts.delete(userId),
    restore, signIn, tokenFor,
  };
}
