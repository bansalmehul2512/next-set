// Request handling, independent of where it is hosted.
import { createHash, randomBytes } from 'node:crypto';
import { easeSession, findRamp, readChoice, type EaseChoice, type Ramp } from './ease.ts';
import { propose, type Feel, type Target } from './engine.ts';
import type { Hevy } from './hevy.ts';
import { trackRecord } from './record.ts';
import type { Level, Source } from './recovery.ts';
import { TODAY, buildToday, buildUpdate, mainLifts } from './routine.ts';
import type { ExerciseTemplate, HistorySet, Routine } from './types.ts';
import type { Unit } from './units.ts';
import { escape, notice, routineList, sessionPage, updatePage, type Day, type Status } from './views.ts';

export const respond = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      'referrer-policy': 'same-origin',
      'cache-control': 'no-store',
    },
  });

/** The page shown after an update carries the routine as it was, so nothing has to be saved here. */
function earlierVersion(value: FormDataEntryValue | null): Routine | null {
  try {
    const routine = JSON.parse(String(value));
    return typeof routine?.title === 'string' && Array.isArray(routine.exercises) ? routine : null;
  } catch {
    return null;
  }
}

export function createApp(
  hevy: Hevy,
  now: () => Date = () => new Date(),
  sources: Source[] = [],
  session: { csrf?: string; username?: string } = {},
) {
  const csrf = session.csrf ?? randomBytes(24).toString('hex');
  const templates = new Map<string, ExerciseTemplate>();
  let cached: { at: number; statuses: Status[] } | null = null;

  // Reused for 10 minutes to stay within wearable rate limits. A source that fails never blocks the page.
  async function recovery(): Promise<Status[]> {
    if (cached && now().getTime() - cached.at < 600_000) return cached.statuses;
    let failed = false;
    const statuses = await Promise.all(
      sources.map(async (source) => {
        try {
          const reading = await source.read(now());
          return { source: source.label, level: reading?.level, summary: reading?.summary ?? 'nothing from today or yesterday' };
        } catch (error) {
          failed = true;
          console.error(source.label, error instanceof Error ? error.message : error);
          return { source: source.label, summary: 'could not be read' };
        }
      }),
    );
    if (!failed) cached = { at: now().getTime(), statuses };
    return statuses;
  }

  /** Where the day starts before the person chooses: the most cautious wearable wins. */
  async function startingLevel(): Promise<{ level: Level; readings: Status[] }> {
    const readings = await recovery();
    const levels = readings.map((r) => r.level);
    return { level: levels.includes('minimum') ? 'minimum' : levels.includes('lighter') ? 'lighter' : 'full', readings };
  }

  /** A problem finding the break only costs the easing-in option, never the page. */
  async function currentRamp(choice: EaseChoice | null): Promise<Ramp | null> {
    try {
      return findRamp(await hevy.lifts(), choice, now());
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      return null;
    }
  }

  async function analyse(routineId: string, unit: Unit, choice: EaseChoice | null) {
    const [routine, ramp] = await Promise.all([hevy.routine(routineId), currentRamp(choice)]);
    const { exercises } = routine;
    const used: ExerciseTemplate[] = [];
    const histories: HistorySet[][] = [];
    // A few at a time: quick enough to wait for, gentle enough for Hevy's rate limit.
    let next = 0;
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (next < exercises.length) {
          const i = next++;
          const id = exercises[i].exercise_template_id;
          used[i] = templates.get(id) ?? (await hevy.template(id));
          templates.set(id, used[i]);
          histories[i] = await hevy.history(id);
        }
      }),
    );
    const at = now();
    const suggest = (feel: Feel) => exercises.map((e, i) => propose(e, used[i], histories[i], { feel, now: at, unit }));
    const proposals = suggest('good');
    const easier = suggest('rough');
    const records = exercises.map((e, i) => trackRecord(e, used[i], histories[i], unit));
    const day = (level: Level): Day => {
      const advice = level === 'full' ? proposals : easier; // easier days never go up
      // Every exercise gets a weight based on what was last lifted.
      const targets = new Map(advice.flatMap((p, i) => (p.action === 'no-data' ? [] : [[i, p.today] as const])));
      const kept = level === 'minimum' ? [...mainLifts(used)].sort((x, y) => x - y) : exercises.map((_, i) => i);
      return { level, advice, kept, routine: buildToday(routine, level, targets, used) };
    };
    const ease: Day | undefined = ramp ? { level: 'ease', kept: exercises.map((_, i) => i), ...easeSession(routine, used, histories, ramp, at, unit) } : undefined;
    const days = { ease, full: day('full'), lighter: day('lighter'), minimum: day('minimum') };
    // Changes if the routine or any suggestion changes between viewing and approving.
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([routine.updated_at, proposals.map((p) => [p.current, p.proposed]), days.full.routine, days.lighter.routine, days.minimum.routine, ease?.routine]))
      .digest('hex');
    return { routine, proposals, records, days, ramp, unit, fingerprint };
  }

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Hevy shares a person's unit only with an extra profile permission, so it is a switch kept in a cookie instead.
    const cookies = request.headers.get('cookie') ?? '';
    const unit: Unit = /(?:^|; )ns_unit=lb(?:;|$)/.test(cookies) ? 'lb' : 'kg';
    const choice = readChoice(cookies.match(/(?:^|; )ns_ease=([^;]*)/)?.[1] ?? '');
    if (request.method === 'GET' && url.pathname === '/ease') {
      const back = url.searchParams.get('back') ?? '';
      const picked = readChoice(`${url.searchParams.get('length')}.${url.searchParams.get('from')}`);
      if (!picked || picked.from > now().getTime()) return respond(notice('Not found', 'There is nothing at this address.'), 404);
      return new Response(null, {
        status: 302,
        headers: {
          location: /^\/routines\/[\w-]+$/.test(back) ? back : '/',
          'set-cookie': `ns_ease=${picked.length}.${picked.from}; Path=/; HttpOnly; SameSite=Lax; Max-Age=5184000`,
        },
      });
    }
    if (request.method === 'GET' && url.pathname === '/unit') {
      const back = url.searchParams.get('back') ?? '';
      const to = url.searchParams.get('to') === 'lb' ? 'lb' : 'kg';
      return new Response(null, {
        status: 302,
        headers: {
          location: /^\/routines\/[\w-]+(\/update)?$/.test(back) ? back : '/',
          'set-cookie': `ns_unit=${to}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
        },
      });
    }
    if (request.method === 'GET' && url.pathname === '/') {
      const routines = (await hevy.routines()).filter((r) => !r.title.startsWith(TODAY));
      return respond(routineList(routines, session.username ? { username: session.username, csrf } : undefined));
    }

    const match = url.pathname.match(/^\/routines\/([\w-]+)(\/update|\/apply|\/today|\/undo)?$/);
    if (!match) return respond(notice('Not found', 'There is nothing at this address.'), 404);
    const [, routineId, action] = match;

    if (request.method === 'GET' && !action) {
      const [start, analysis] = await Promise.all([startingLevel(), analyse(routineId, unit, choice)]);
      // Easing in is where the day starts after a break, unless a wearable asks for even less.
      const level = analysis.ramp && start.level !== 'minimum' ? 'ease' : start.level;
      return respond(sessionPage({ ...analysis, ...start, level, csrf, now: now().getTime() }));
    }
    if (request.method === 'GET' && action === '/update') {
      return respond(updatePage({ ...(await analyse(routineId, unit, choice)), csrf }));
    }
    if (request.method !== 'POST' || !action || action === '/update') return respond(notice('Not allowed', 'That method is not supported here.'), 405);

    const form = await request.formData();
    if (form.get('csrf') !== csrf) return respond(notice('Page expired', 'Reload the routine and try again.'), 403);

    if (action === '/undo') {
      const previous = earlierVersion(form.get('previous'));
      if (!previous) return respond(notice('Nothing to undo', 'The earlier version is missing from this page.'), 400);
      await hevy.updateRoutine(routineId, buildUpdate(previous, new Map()));
      return respond(notice('Restored', `${previous.title} is back to how it was before your last update.`));
    }

    const { routine, proposals, days, fingerprint } = await analyse(routineId, unit, choice);
    if (form.get('fingerprint') !== fingerprint) {
      return respond(notice('Something changed', 'Your routine or training log changed since you opened this page. Nothing was updated; review it again.'), 409);
    }
    if (action === '/today') {
      const level = String(form.get('today'));
      const day = level === 'full' || level === 'lighter' || level === 'minimum' || level === 'ease' ? days[level] : undefined;
      if (!day) return respond(notice('Pick a day', 'Choose how much to do today first.'), 400);
      const today = day.routine;
      const existing = (await hevy.routines()).find((r) => r.title.startsWith(TODAY));
      if (existing) await hevy.updateRoutine(existing.id, { routine: today });
      else await hevy.createRoutine({ routine: { ...today, folder_id: null } });
      return respond(notice('Ready in Hevy', `Open "${today.title}" in Hevy and start your workout. ${routine.title} is unchanged.`));
    }
    const changes = new Map(
      form.getAll('apply')
        .map(Number)
        .filter((i) => proposals[i]?.changes)
        .map((i) => [i, proposals[i].proposed] as const),
    ) as Map<number, Target>;
    if (!changes.size) return respond(notice('Nothing selected', 'No exercises were ticked, so nothing changed.'));

    await hevy.updateRoutine(routineId, buildUpdate(routine, changes));
    const undo = `<form method="post" action="/routines/${routineId}/undo"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="previous" value="${escape(JSON.stringify(routine))}"><p><button>Undo</button></p><p class="muted">Undo works from this page only, so keep it open until you have checked.</p></form>`;
    return respond(notice('Updated', `${changes.size} exercise${changes.size === 1 ? '' : 's'} updated in ${routine.title}. Open Hevy to check.`, undo));
  }

  return async (request: Request): Promise<Response> => {
    try {
      return await route(request);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      return respond(notice('Could not reach Hevy', 'The request failed. If you were updating, check the routine in Hevy before retrying.'), 502);
    }
  };
}
