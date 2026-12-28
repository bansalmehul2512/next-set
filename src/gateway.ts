// Sits in front of the app when Hevy sign-in is configured: works out who is
// asking and hands the request to an app bound to that person's account only.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { accountStore, authorizeUrl, type HevyCredentials } from './accounts.ts';
import { createApp, respond } from './app.ts';
import { hevyClient } from './hevy.ts';
import type { Source } from './recovery.ts';
import { vault } from './vault.ts';
import { landing, notice, privacy } from './views.ts';

export interface GatewayOptions {
  credentials: HevyCredentials;
  dataDir: string;
  /** Hevy username of whoever set up the wearables. Nobody else sees their readings. */
  owner?: string;
  ownerSources?: Source[];
  contact?: string;
  /** Who stores the data and where, for the privacy page. */
  hosting?: string;
  /** Encrypts everything saved to disk. */
  key?: Buffer;
  now?: () => Date;
  fetcher?: typeof fetch;
}

const SESSION_DAYS = 30;

export function createGateway(options: GatewayOptions) {
  const { credentials, now = () => new Date(), fetcher = fetch } = options;
  const store = accountStore(options.dataDir, credentials, fetcher, vault(options.key));
  const redirectUri = new URL(credentials.redirectUri);
  const key = createHmac('sha256', credentials.clientSecret).update('next-set-session').digest();
  const apps = new Map<string, { handle: (r: Request) => Promise<Response>; csrf: string }>();

  const sign = (value: string) => createHmac('sha256', key).update(value).digest('hex');
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const cookie = (name: string, value: string, maxAge: number) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${redirectUri.protocol === 'https:' ? '; Secure' : ''}`;
  const readCookie = (request: Request, name: string) =>
    request.headers.get('cookie')?.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] ?? '';

  function sessionUser(request: Request): string | null {
    const [userId, expires, signature] = readCookie(request, 'ns_session').split('.');
    if (!signature || !same(signature, sign(`${userId}.${expires}`))) return null;
    return Number(expires) > now().getTime() ? userId : null;
  }

  function redirect(location: string, ...cookies: string[]) {
    const headers = new Headers({ location, 'cache-control': 'no-store' });
    for (const c of cookies) headers.append('set-cookie', c);
    return new Response(null, { status: 302, headers });
  }

  async function callback(request: Request, url: URL) {
    if (url.searchParams.get('error')) return respond(notice('Not connected', 'You declined access, so nothing was saved.'));
    const state = url.searchParams.get('state') ?? '';
    const code = url.searchParams.get('code');
    const expected = readCookie(request, 'ns_state');
    if (!code || !state || !same(state, expected)) {
      // Going back to an old approval page after signing in is harmless.
      const userId = sessionUser(request);
      if (userId && (await store.get(userId))) return redirect('/');
      console.error(`Sign-in rejected: ${expected ? 'state did not match' : 'no state cookie'}`);
      return respond(notice('Sign-in expired', 'That approval page was out of date. Nothing was saved.', '<p><a href="/login">Connect Hevy again</a></p>'), 400);
    }
    const account = await store.signIn(code);
    apps.delete(account.user_id);
    const expires = now().getTime() + SESSION_DAYS * 86_400_000;
    const value = `${account.user_id}.${expires}.${sign(`${account.user_id}.${expires}`)}`;
    return redirect('/', cookie('ns_session', value, SESSION_DAYS * 86_400), cookie('ns_state', '', 0));
  }

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/privacy') return respond(privacy({ contact: options.contact, hosting: options.hosting, encrypted: !!options.key, days: SESSION_DAYS }));
    if (url.pathname === '/login') {
      // The state cookie has to be set on the same host Hevy will send the person back to.
      if (url.host !== redirectUri.host) return redirect(`${redirectUri.origin}/login`);
      // A second tab reuses the pending value, so approving from either one works.
      const pending = readCookie(request, 'ns_state');
      const state = /^[a-f0-9]{48}$/.test(pending) ? pending : randomBytes(24).toString('hex');
      return redirect(authorizeUrl(credentials, state), cookie('ns_state', state, 3600));
    }
    if (url.pathname === redirectUri.pathname) return callback(request, url);

    const userId = sessionUser(request);
    const account = userId ? await store.get(userId) : null;
    if (!account) {
      return request.method === 'GET' && url.pathname === '/' ? respond(landing()) : redirect('/');
    }

    let app = apps.get(account.user_id);
    if (!app) {
      const csrf = sign(`csrf.${account.user_id}`); // the same after a restart, so open pages keep working
      const owner = options.owner && account.username === options.owner;
      app = {
        csrf,
        handle: createApp(
          hevyClient({ token: store.tokenFor(account.user_id) }, fetcher),
          store.backups(account.user_id),
          now,
          owner ? options.ownerSources : [],
          { csrf, username: account.username },
        ),
      };
      apps.set(account.user_id, app);
    }

    if (url.pathname === '/disconnect' && request.method === 'POST') {
      if ((await request.formData()).get('csrf') !== app.csrf) {
        return respond(notice('Page expired', 'Reload the home page and try again.'), 403);
      }
      await store.remove(account.user_id);
      apps.delete(account.user_id);
      const page = respond(notice('Disconnected', 'Next Set deleted your sign-in and saved routine versions. Routines in Hevy are unchanged.'));
      page.headers.append('set-cookie', cookie('ns_session', '', 0));
      return page;
    }
    return app.handle(request);
  }

  async function handle(request: Request): Promise<Response> {
    try {
      return await route(request);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      return respond(notice('Sign-in failed', 'Hevy could not be reached or refused the request. Try again from the home page.'), 502);
    }
  }

  /** A session lasts SESSION_DAYS, so an account unused for that long can no longer be reached by anyone. */
  const sweep = () => store.removeUnused(new Date(now().getTime() - SESSION_DAYS * 86_400_000));

  return { handle, sweep };
}
