// Hevy sign-in and one folder of files per person.
// Hevy refresh tokens work once, so the new one is saved before it is used.
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Backups } from './app.ts';
import type { Credentials } from './oauth.ts';
import { vault } from './vault.ts';

export type HevyCredentials = Omit<Credentials, 'tokenFile'>;

export interface Account {
  user_id: string;
  username: string;
  access_token: string;
  refresh_token: string;
}

const TOKEN_URL = 'https://hevy.com/api/token';
const safe = (id: string) => /^[\w-]+$/.test(id);

export function authorizeUrl(c: HevyCredentials, state: string): string {
  const query = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, state });
  return `https://hevy.com/oauth/authorize?${query}`;
}

export function fileBackups(dir: string, files = vault()): Backups {
  const file = (id: string) => join(dir, `${id.replace(/[^\w-]/g, '')}.json`);
  return {
    save: (routine) => files.write(file(routine.id), routine),
    load: (id) => files.read(file(id)),
  };
}

export function accountStore(dir: string, c: HevyCredentials, fetcher: typeof fetch = fetch, files = vault()) {
  const folder = (userId: string) => join(dir, 'users', userId);
  const refreshing = new Map<string, Promise<Account>>();

  const accountFile = (userId: string) => join(folder(userId), 'account.json');
  const get = async (userId: string) => (safe(userId) ? files.read<Account>(accountFile(userId)) : null);
  const save = (account: Account) => files.write(accountFile(account.user_id), account);

  const remove = (userId: string) => (safe(userId) ? rm(folder(userId), { recursive: true, force: true }) : Promise.resolve());

  /** Deletes everyone whose sign-in was last renewed before this time. */
  async function removeUnused(before: Date): Promise<number> {
    const ids = await readdir(join(dir, 'users')).catch((error) => {
      if (error.code === 'ENOENT') return [] as string[];
      throw error;
    });
    let removed = 0;
    for (const id of ids.filter(safe)) {
      const saved = await stat(accountFile(id)).catch(() => null);
      if (!saved || saved.mtime >= before) continue; // nothing saved yet: someone may be signing in
      await remove(id);
      removed++;
    }
    return removed;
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
    if (!safe(data.user_id ?? '')) throw new Error('Hevy did not say who signed in');
    const account = {
      user_id: data.user_id,
      username: data.username,
      access_token: data.access_token,
      refresh_token: data.refresh_token,
    };
    await save(account);
    return account;
  }

  async function refresh(account: Account): Promise<Account> {
    const response = await request({ grant_type: 'refresh_token', refresh_token: account.refresh_token });
    if (response.status === 400 || response.status === 401) {
      // Access was withdrawn or the token is spent: forget the person and let them sign in again.
      await remove(account.user_id);
    }
    if (!response.ok) throw new Error(`Hevy refused to renew the sign-in (${response.status})`);
    const data = (await response.json()) as Account;
    const next = { ...account, access_token: data.access_token, refresh_token: data.refresh_token };
    await save(next);
    return next;
  }

  /** Current access token. Pass the one Hevy just rejected to get a new one. */
  function tokenFor(userId: string) {
    return async (rejected?: string): Promise<string> => {
      let pending = refreshing.get(userId);
      if (!pending) {
        const account = await get(userId);
        if (!account) throw new Error('Not signed in');
        if (account.access_token !== rejected) return account.access_token;
        pending = refreshing.get(userId);
        if (!pending) {
          pending = refresh(account).finally(() => refreshing.delete(userId));
          refreshing.set(userId, pending);
        }
      }
      return (await pending).access_token;
    };
  }

  return { get, signIn, remove, removeUnused, tokenFor, backups: (userId: string) => fileBackups(join(folder(userId), 'backups'), files) };
}
