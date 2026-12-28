// Sits in front of the app when Hevy sign-in is configured: works out who is
// asking and hands the request to an app bound to that person's account only.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { accountStore, authorizeUrl, type Account, type HevyCredentials } from './accounts.ts';
import { createApp, respond } from './app.ts';
import { hevyClient } from './hevy.ts';
import type { Source } from './recovery.ts';
import { sealer } from './seal.ts';
import { landing, notice, privacy } from './views.ts';

export interface GatewayOptions {
  credentials: HevyCredentials;
  /** Hevy username of whoever set up the wearables. Nobody else sees their readings. */
  owner?: string;
  ownerSources?: Source[];
  contact?: string;
  /** Who runs the server and where, for the privacy page. */
  hosting?: string;
  now?: () => Date;
  fetcher?: typeof fetch;
}

/** What the browser keeps, encrypted. */
interface Session {
  account: Account;
  expires: number;
}

const DAY = 86_400_000;
const SESSION_DAYS = 30;
const IDLE = 3_600_000; // after this long without a visit, a person is dropped from memory

export function createGateway(options: GatewayOptions) {
  const { credentials, now = () => new Date(), fetcher = fetch } = options;
  const store = accountStore(credentials, fetcher, now);
  const redirectUri = new URL(credentials.redirectUri);
  const sessions = sealer(credentials.clientSecret, 'next-set-session');
  const csrfKey = createHmac('sha256', credentials.clientSecret).update('next-set-csrf').digest();
  const apps = new Map<string, { handle: (r: Request) => Promise<Response>; csrf: string; used: number }>();

  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const cookie = (name: string, value: string, maxAge: number) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${redirectUri.protocol === 'https:' ? '; Secure' : ''}`;
  const readCookie = (request: Request, name: string) =>
    request.headers.get('cookie')?.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] ?? '';
  const sessionCookie = (session: Session) =>
    cookie('ns_session', sessions.seal(session), Math.max(0, Math.floor((session.expires - now().getTime()) / 1000)));

  function readSession(request: Request): Session | null {
    const session = sessions.open<Session>(readCookie(request, 'ns_session'));
    return session && session.expires > now().getTime() ? session : null;
  }

  function dropIdle() {
    for (const [userId, app] of apps) {
      if (now().getTime() - app.used < IDLE) continue;
      apps.delete(userId);
      store.remove(userId);
    }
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
      if (readSession(request)) return redirect('/');
      console.error(`Sign-in rejected: ${expected ? 'state did not match' : 'no state cookie'}`);
      return respond(notice('Sign-in expired', 'That approval page was out of date. Nothing was saved.', '<p><a href="/login">Connect Hevy again</a></p>'), 400);
    }
    const account = await store.signIn(code);
    apps.delete(account.user_id);
    return redirect('/', sessionCookie({ account, expires: now().getTime() + SESSION_DAYS * DAY }), cookie('ns_state', '', 0));
  }

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/privacy') return respond(privacy({ contact: options.contact, hosting: options.hosting, days: SESSION_DAYS }));
    if (url.pathname === '/login') {
      // The state cookie has to be set on the same host Hevy will send the person back to.
      if (url.host !== redirectUri.host) return redirect(`${redirectUri.origin}/login`);
      // A second tab reuses the pending value, so approving from either one works.
      const pending = readCookie(request, 'ns_state');
      const state = /^[a-f0-9]{48}$/.test(pending) ? pending : randomBytes(24).toString('hex');
      return redirect(authorizeUrl(credentials, state), cookie('ns_state', state, 3600));
    }
    if (url.pathname === redirectUri.pathname) return callback(request, url);

    dropIdle();
    const session = readSession(request);
    if (!session) return request.method === 'GET' && url.pathname === '/' ? respond(landing()) : redirect('/');
    store.restore(session.account);
    const { user_id: userId, username } = session.account;

    let app = apps.get(userId);
    if (!app) {
      // The same after a restart, so pages that are already open keep working.
      const csrf = createHmac('sha256', csrfKey).update(userId).digest('hex');
      const owner = options.owner && username === options.owner;
      app = {
        csrf,
        used: 0,
        handle: createApp(hevyClient({ token: store.tokenFor(userId) }, fetcher), now, owner ? options.ownerSources : [], { csrf, username }),
      };
      apps.set(userId, app);
    }
    app.used = now().getTime();

    if (url.pathname === '/disconnect' && request.method === 'POST') {
      if ((await request.formData()).get('csrf') !== app.csrf) {
        return respond(notice('Page expired', 'Reload the home page and try again.'), 403);
      }
      store.remove(userId);
      apps.delete(userId);
      const page = respond(notice('Disconnected', 'Next Set deleted your sign-in from this browser and from its memory. Routines in Hevy are unchanged. If you also connected on another device, disconnect there too, or remove Next Set in your Hevy settings to end access everywhere.'));
      page.headers.append('set-cookie', cookie('ns_session', '', 0));
      return page;
    }

    const response = await app.handle(request);
    const current = store.get(userId);
    if (!current) {
      const page = respond(notice('Sign in again', 'Hevy ended this connection, so nothing more can be read or changed.', '<p><a href="/login">Connect Hevy again</a></p>'), 401);
      page.headers.append('set-cookie', cookie('ns_session', '', 0));
      return page;
    }
    // Hevy issued new tokens during this request: the browser's copy has to follow.
    if (current.renewed !== session.account.renewed) response.headers.append('set-cookie', sessionCookie({ ...session, account: current }));
    return response;
  }

  async function handle(request: Request): Promise<Response> {
    try {
      return await route(request);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      return respond(notice('Sign-in failed', 'Hevy could not be reached or refused the request. Try again from the home page.'), 502);
    }
  }

  return handle;
}
