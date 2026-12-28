// Every page. No scripts: day switching and expanding rows are plain HTML and CSS.
import { LENGTHS, percent, type Ramp } from './ease.ts';
import { RECENT_DAYS, type Proposal, type Target } from './engine.ts';
import { combine, type Tally, type TrackRecord } from './record.ts';
import type { Level } from './recovery.ts';
import type { buildToday } from './routine.ts';
import type { Routine, RoutineSet } from './types.ts';
import { showWeight, type Unit } from './units.ts';

export const escape = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const CSS = `
:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--soft:#f1f2f5;--line:#e2e4e9;--text:#17181c;--muted:#5c616b;--accent:#2457d6;--on:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#0f1013;--card:#191b1f;--soft:#24272d;--line:#2f333b;--text:#f1f2f4;--muted:#a4a9b4;--accent:#8fb0ff;--on:#0f1013}}
*{box-sizing:border-box}
body{font:16px/1.5 system-ui,sans-serif;margin:0;background:var(--bg);color:var(--text)}
main{max-width:30rem;margin:0 auto;padding:1rem 1rem 2rem}
a{color:var(--accent)} h1{font-size:1.4rem;line-height:1.25;margin:.25rem 0} p{margin:.5rem 0} ul{margin:.4rem 0;padding-left:1.2rem}
small,.muted{color:var(--muted);font-size:.875rem}
.bar{display:flex;justify-content:space-between;align-items:center;gap:1rem;min-height:2.75rem}
.bar a{padding:.5rem 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:0 1rem;margin:.75rem 0}
.pad{padding:1rem}
.days{border:0;margin:1rem 0 .5rem;padding:.25rem;background:var(--soft);border-radius:12px;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:.25rem}
.ramp a,.on{display:inline-block;padding:.4rem .7rem} .ramp .stop{padding-left:0}
.days label{position:relative;text-align:center;padding:.6rem 0;border-radius:9px;color:var(--muted);cursor:pointer}
.days input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}
.days label:has(:checked){background:var(--card);color:var(--text);font-weight:600;box-shadow:0 0 0 1px var(--line)}
label:has(:focus-visible),summary:focus-visible,a:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.day{display:none}
form:has(#ease:checked) .ease,form:has(#full:checked) .full,form:has(#lighter:checked) .lighter,form:has(#minimum:checked) .minimum{display:block}
@supports not selector(:has(*)){.day{display:block}}
.row{border-top:1px solid var(--line)} .row:first-child{border-top:0}
summary{list-style:none;cursor:pointer;padding:.8rem 0;border-radius:6px} summary::-webkit-details-marker{display:none}
.line{display:flex;justify-content:space-between;align-items:baseline;gap:1rem} .line b{font-weight:600} .line .n{text-align:right;flex:none;max-width:60%}
.more::after{content:"";display:inline-block;width:.4rem;height:.4rem;margin-left:.5rem;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-.15rem) rotate(45deg)}
details[open]>summary .more::after{transform:translateY(.05rem) rotate(-135deg)}
.why{background:var(--soft);border-radius:10px;padding:.7rem .9rem;margin-bottom:.8rem;font-size:.925rem} .why p:first-child{margin-top:0} .why p:last-child{margin-bottom:0}
.why summary{padding:.3rem 0;color:var(--muted);text-decoration:underline}
.pick{display:grid;grid-template-columns:auto 1fr;gap:0 .75rem} .pick>input,.pick>span{margin-top:1rem;width:1.25rem;height:1.25rem}
button,.button{display:block;width:100%;font:inherit;font-weight:600;text-align:center;text-decoration:none;padding:.8rem 1rem;border-radius:12px;border:0;background:var(--accent);color:var(--on);cursor:pointer}
.quiet{background:transparent;color:var(--accent);border:1px solid var(--line)}
.save{position:sticky;bottom:0;background:var(--bg);padding:.75rem 0;text-align:center} .save small{display:block;margin-top:.4rem}
.list a{display:block;padding:.9rem 0;color:inherit;text-decoration:none} .list a:hover b{color:var(--accent)}
footer{margin-top:2rem;font-size:.8rem;color:var(--muted)}
`;

export const page = (title: string, body: string) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Next Set</title>
<style>${CSS}</style><body><main>${body}
<footer>Next Set is an independent project, not made or endorsed by Hevy. It is not medical advice: stop if something hurts.</footer></main>`;

export const routineList = (routines: Routine[], account?: { username: string; csrf: string }) =>
  page('Your routines', `<h1>What are you training?</h1>
<p class="muted">Pick a routine to see today's weights. Nothing changes in Hevy until you press a button.</p>
${routines.length
    ? `<div class="card list">${routines.map((r) => `<div class="row"><a href="/routines/${encodeURIComponent(r.id)}"><b>${escape(r.title)}</b><br><small>${r.exercises.length} exercise${r.exercises.length === 1 ? '' : 's'}</small></a></div>`).join('')}</div>`
    : '<div class="card pad">You have no routines in Hevy yet. Create one there, then reload this page.</div>'}
${account ? `<form method="post" action="/disconnect"><input type="hidden" name="csrf" value="${escape(account.csrf)}">
<p class="muted">Signed in as ${escape(account.username)} · <a href="/privacy">Privacy</a></p>
<button class="quiet">Disconnect and delete my data</button></form>` : ''}`);

export const landing = () =>
  page('Connect Hevy', `<h1>Next Set</h1>
<p>Know what to lift before you walk in. Next Set checks your Hevy routine against what you actually lifted, sizes today's session to how you feel, and shows how often its advice would have worked for you.</p>
<p><a class="button" href="/login">Connect Hevy</a></p>
<p class="muted">Reads your workouts, routines and exercises. Changes a routine only when you press a button. You need to be 16 or older. <a href="/privacy">Privacy</a></p>`);

export const privacy = ({ contact, hosting, days }: { contact?: string; hosting?: string; days: number }) =>
  page('Privacy', `<p><a href="/">← Home</a></p><h1>Privacy</h1>
<ul>
<li><strong>Read from Hevy:</strong> your username, routines, exercise details and the sets you have logged. They are used to make your suggestions and are not saved.</li>
<li><strong>Kept:</strong> only your Hevy sign-in, encrypted in a cookie in your own browser for up to ${days} days. The server holds it in memory while you use Next Set and has no database.</li>
${hosting ? `<li><strong>Runs on:</strong> ${escape(hosting)}. Nobody else receives your data. Error logs can include routine or exercise IDs, never your sign-in or workouts.</li>` : ''}
<li><strong>Written to Hevy:</strong> only when you press a button.</li>
<li><strong>Cookies:</strong> one to keep you signed in, one used during sign-in, one that remembers kg or lb, and one that remembers when you chose to ease back in, for up to 60 days. No tracking or analytics.</li>
<li><strong>Not done:</strong> your data is not sold, shared, combined with other people's, or used to train or prompt any AI model.</li>
<li><strong>Deleting:</strong> press Disconnect on the home page to delete your sign-in, on each device you connected. Removing Next Set in your Hevy settings ends its access everywhere at once.</li>
</ul>
${contact ? `<p>Questions or requests: ${escape(contact)}</p>` : ''}`);

const target = (t: Pick<Target, 'weight_kg' | 'reps' | 'duration_seconds'>, unit: Unit) => {
  if (t.duration_seconds != null) return `${t.duration_seconds}s`;
  const weight = t.weight_kg != null ? showWeight(t.weight_kg, unit) : '';
  const reps = t.reps != null ? (weight ? String(t.reps) : `${t.reps} reps`) : '';
  return [weight, reps].filter(Boolean).join(' × ') || 'As planned';
};

const LABEL = { increase: 'Go up', 'add-reps': 'Add a rep', hold: 'Repeat', reduce: 'Ease off', 'no-data': 'As planned' };
const ENOUGH = 5; // past cases needed before quoting a rate

const working = (sets: RoutineSet[]) => sets.filter((s) => s.type === 'normal' || s.type === 'failure');
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const rate = (t: Tally) => `${t.reached} of ${t.used} times (${Math.round((t.reached / t.used) * 100)}%)`;
const farOff = (p: Proposal) =>
  p.last != null && !!p.current.weight_kg && Math.abs(p.current.weight_kg - p.last.weight_kg) > p.current.weight_kg * 0.15;

function evidence(p: Proposal): string {
  if (p.action === 'no-data') return '';
  if (p.confidence === 'low') return `Thin evidence${p.thin ? `: ${p.thin}` : ''}.`;
  return p.confidence === 'high' ? 'Strong evidence.' : 'Some evidence.';
}

/** How the same advice has worked out on this exercise before. */
function pastResult(p: Proposal, record: TrackRecord): string {
  if (p.action !== 'add-reps' && p.action !== 'increase') return '';
  const tally = record[p.action];
  if (tally.used < ENOUGH) return `Too few past cases on this exercise to say how often this works (${tally.used}).`;
  const note = p.action === 'increase' ? ' You chose those days yourself, so this can flatter it.'
    : tally.reached / tally.used < 1 / 3 ? ' You rarely manage this on every set, so matching last time is fine too.' : '';
  return `When you did this before, every set got there ${rate(tally)}.${note}`;
}

/** The panel behind each exercise: what happened, why this number, and what it cannot tell. */
function why(p: Proposal, record: TrackRecord, unit: Unit, extra = '', when = 'Last time'): string {
  const sessions = p.evidence.map((s) => `${escape(s.date.slice(0, 10))}: ${s.sets
    .map((x) => escape(x.duration_seconds != null ? `${x.duration_seconds}s` : `${x.weight_kg != null ? `${showWeight(x.weight_kg, unit)} × ` : ''}${x.reps}`) + (x.rpe != null ? ` @${escape(x.rpe)}` : ''))
    .join(', ')}`);
  const past = [evidence(p), extra ? '' : pastResult(p, record)].filter(Boolean).join(' ');
  return `<div class="why">${sessions.length ? `<p>${when}, ${sessions[0]}</p>` : ''}<p>${escape(p.reason)}${extra ? ` ${escape(extra)}` : ''}</p>${past ? `<p class="muted">${escape(past)}</p>` : ''}
${p.limits.length || sessions.length > 1 ? `<details><summary>What this cannot tell</summary>
${p.limits.length ? `<ul>${p.limits.map((l) => `<li>${escape(l)}</li>`).join('')}</ul>` : ''}${sessions.length > 1 ? `<p class="muted">Earlier: ${sessions.slice(1).join('<br>')}</p>` : ''}</details>` : ''}</div>`;
}

const unitSwitch = (unit: Unit, back: string) =>
  `<small>${unit === 'kg' ? `<strong>kg</strong> · <a href="/unit?to=lb&amp;back=${back}">lb</a>` : `<a href="/unit?to=kg&amp;back=${back}">kg</a> · <strong>lb</strong>`}</small>`;

export interface Status {
  source: string;
  level?: Level;
  summary: string;
}

export type Kind = Level | 'ease';

/** One way to train this routine today. `kept` holds the positions of its exercises in the original. */
export interface Day {
  level: Kind;
  advice: Proposal[];
  kept: number[];
  routine: Pick<ReturnType<typeof buildToday>, 'title' | 'notes' | 'exercises'>;
}

interface Analysis {
  routine: Routine;
  proposals: Proposal[];
  records: TrackRecord[];
  unit: Unit;
  csrf: string;
  fingerprint: string;
}

const LEVEL = { ease: 'Ease in', full: 'Full', lighter: 'Lighter', minimum: 'Minimum' };
const ABOUT = {
  ease: 'Lighter weights, fewer sets, no drop sets.',
  full: 'Goes up only where your log supports it.',
  lighter: 'One set fewer each, no increases.',
  minimum: 'Main lifts only, no increases. Stop with about 3 reps in reserve.',
};

function dayList(day: Day, { routine, records, unit }: Analysis): string {
  const total = day.routine.exercises.reduce((n, e) => n + working(e.sets).length, 0);
  const rows = day.routine.exercises.map((exercise, position) => {
    const index = day.kept[position];
    const p = day.advice[index];
    const sets = working(exercise.sets);
    const goal = [...new Set(sets.map((s) => target(s, unit)))].join(' / ');
    // A raise resting on thin evidence is shown on the update page, but today repeats last time.
    const held = p.action === 'increase' && p.confidence === 'low';
    const extra = held ? `The evidence for going up is thin, so today repeats ${target(p.today, unit)}.` : '';
    const label = held ? 'Repeat' : day.level !== 'ease' || p.action === 'no-data' ? LABEL[p.action] : p.action === 'reduce' ? 'Lighter' : 'Same target';
    const planned = farOff(p) ? `routine says ${showWeight(p.current.weight_kg!, unit)}` : 'why';
    return `<details class="row"><summary><span class="line"><b>${escape(routine.exercises[index].title)}</b><b class="n">${escape(goal || 'As planned')}</b></span>
<span class="line muted"><span>${count(sets.length, 'set')} · ${label}</span><span class="more">${planned}</span></span></summary>${why(p, records[index], unit, extra, day.level === 'ease' ? 'Before easing in' : undefined)}</details>`;
  });
  return `<section class="day ${day.level}" aria-label="${LEVEL[day.level]} session"><p class="muted">${count(rows.length, 'exercise')}, ${count(total, 'set')}. ${ABOUT[day.level]}</p>
<div class="card">${rows.join('')}</div></section>`;
}

/** Says why the session is lighter and lets the person change the length or stop. */
function rampCard(ramp: Ramp, back: string): string {
  const link = (length: number, text: string) => `<a href="/ease?length=${length}&amp;from=${ramp.from}&amp;back=${back}">${text}</a>`;
  const off = ramp.daysOff > RECENT_DAYS ? `You had ${ramp.daysOff} days without lifting. ` : '';
  return `<div class="card pad ramp"><strong>Easing back in: workout ${ramp.step} of ${ramp.length}</strong>
<p class="muted">${off}Today is about ${percent(ramp.weight)} of your earlier weights with fewer sets, then a little more each workout.</p>
<div>Workouts: ${LENGTHS.filter((n) => n >= ramp.step).map((n) => (n === ramp.length ? `<strong class="on">${n}</strong>` : link(n, String(n)))).join('')}</div>
<div>${link(0, 'Train as usual').replace('<a ', '<a class="stop" ')}</div></div>`;
}

export function sessionPage(args: Analysis & { days: Record<Level, Day> & { ease?: Day }; ramp: Ramp | null; level: Kind; readings: Status[]; now: number }) {
  const { routine, proposals, unit, days, ramp, level, readings, csrf, fingerprint, now } = args;
  const base = `/routines/${encodeURIComponent(routine.id)}`;
  const compared = proposals.filter((p) => p.last && p.current.weight_kg).length;
  const off = proposals.filter(farOff).length;
  const status = off ? `${off} of ${count(compared, 'weight')} in this routine ${off === 1 ? 'is' : 'are'} out of date.`
    : compared ? 'Your routine matches what you last lifted.' : '';
  const shown = [days.ease, days.full, days.lighter, days.minimum].filter((d) => d != null);
  return page(routine.title, `<div class="bar"><a href="/">← Routines</a>${unitSwitch(unit, base)}</div>
<h1>${escape(routine.title)}</h1>
<p class="muted">${status} ${proposals.some((p) => p.changes) ? `<a href="${base}/update">Update my routine</a>` : ''}</p>
${ramp ? rampCard(ramp, base) : ''}
<form method="post" action="${base}/today">
<input type="hidden" name="csrf" value="${escape(csrf)}"><input type="hidden" name="fingerprint" value="${escape(fingerprint)}">
<div class="days" role="radiogroup" aria-label="How much today?">${shown.map(({ level: l }) => `<label><input type="radio" name="today" id="${l}" value="${l}"${l === level ? ' checked' : ''}>${LEVEL[l]}</label>`).join('')}</div>
${readings.map((r) => `<p class="muted">${escape(r.source)}: ${escape(r.summary)}${r.level ? ` (${LEVEL[r.level].toLowerCase()} day)` : ''}</p>`).join('')}
${shown.map((d) => dayList(d, args)).join('')}
${ramp ? '' : `<p class="muted">Been ill or away? <a href="/ease?length=3&amp;from=${now}&amp;back=${base}">Ease back in</a></p>`}
<div class="save"><button>Save today's session</button><small>Goes to Hevy as a separate routine. This one stays as it is.</small></div>
</form>`);
}

function overallRecord(records: TrackRecord[]): string {
  const total = combine(records);
  const lines = [
    total['add-reps'].used >= ENOUGH ? `<li><strong>Add a rep:</strong> every set got there ${rate(total['add-reps'])}.</li>` : '',
    total.increase.used >= ENOUGH ? `<li><strong>Go up:</strong> every set reached the lower rep target ${rate(total.increase)}.</li>` : '',
  ].join('');
  return `<div class="card pad"><strong>Would this advice have worked for you before?</strong>
${lines ? `<ul>${lines}</ul>` : '<p>There are too few past cases in this routine to say.</p>'}
<details><summary><span class="more">How this is worked out</span></summary><p class="muted">Next Set replays its rules over your past sessions of these exercises, using only what was logged up to that day and today's rep ranges. It counts the times you then used the weight it would have suggested (${total['add-reps'].used + total.increase.used} of ${total['add-reps'].suggested + total.increase.suggested}). You chose those weights yourself, probably on days you felt ready, so this can flatter the advice. It does not prove the advice caused the result.</p></details></div>`;
}

export function updatePage(args: Analysis) {
  const { routine, proposals, records, unit, csrf, fingerprint } = args;
  const base = `/routines/${encodeURIComponent(routine.id)}`;
  const rows = proposals.map((p, i) => {
    const title = escape(routine.exercises[i].title);
    const checked = p.confidence !== 'low' || p.easier ? ' checked' : '';
    const box = p.changes ? `<input type="checkbox" name="apply" value="${i}"${checked} aria-label="Change ${title}">` : '<span></span>';
    const change = p.changes ? `${target(p.current, unit)} → ${target(p.proposed, unit)}` : `${target(p.current, unit)}, already set`;
    return `<div class="row pick">${box}<details><summary><span class="line"><b>${title}</b></span>
<span class="line"><span>${escape(change)}</span><small class="more">${p.changes ? LABEL[p.action] : 'why'}</small></span></summary>${why(p, records[i], unit)}</details></div>`;
  });
  const any = proposals.some((p) => p.changes);
  return page(`Update ${routine.title}`, `<div class="bar"><a href="${base}">← Today</a>${unitSwitch(unit, `${base}/update`)}</div>
<h1>Update ${escape(routine.title)}</h1>
<p class="muted">Changes the routine itself, for every future session. Suggestions that ask for more on thin evidence start unticked.</p>
${overallRecord(records)}
<form method="post" action="${base}/apply">
<input type="hidden" name="csrf" value="${escape(csrf)}"><input type="hidden" name="fingerprint" value="${escape(fingerprint)}">
<div class="card">${rows.join('')}</div>
${any ? `<div class="save"><button>Update routine in Hevy</button><small>Also adds a note like "Aim: 6 reps", because Hevy shows only the rep range. You can undo it on the next page.</small></div>` : '<p>Nothing to change: this routine already matches the suggestions.</p>'}
</form>`);
}

export const notice = (title: string, message: string, extra = '') =>
  page(title, `<h1>${escape(title)}</h1><p>${escape(message)}</p>${extra}<p><a href="/">← All routines</a></p>`);
