// api/dashboard/_agenda-live.js — live calendar extras for the agenda.
//
// Dec 12, 2026 (oz: fix snapshot-only things): birthdays + one-off
// events used to come only from the morning snapshot. They now come
// from api.casuconsulto.click/agenda (~/workspace/agenda-api on ec2),
// which holds the dedicated google oauth refresh token server-side —
// vercel has no google credential and the muse connector token store
// is muse-managed, not extractable. This fetch is server-side with
// AGENDA_READ_TOKEN (env, same pattern as TASKS_READ_TOKEN); the
// token never reaches a browser, and /view-data's allowlist scrub
// still decides what leaves: agenda entries are time/title/detail
// (today) and date/title/detail (upcoming), exactly the snapshot
// fields. Extras carry title + time only upstream; nothing widens.
//
// Until oz provisions the oauth client, agenda-api answers honest
// {live:false, stale:true, extras:[]} and mergeAgendaExtras keeps the
// snapshot birthday extras as the stale-marked fallback — same
// behavior as before this module existed, never silent. Only live
// payloads are cached (15m), so provisioning goes live on the next
// request instead of after a cache TTL.
'use strict';

const AGENDA_URL = 'https://api.casuconsulto.click/agenda/extras.json';
const AGENDA_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;
const TZ = 'America/Chicago';

let cache = null; // {at, extras} — live payloads only

// agenda-api extras -> null when not live/unreachable/no token.
// deps: {fetchImpl, token, url} injectable for tests.
async function fetchAgendaExtras(deps = {}) {
  const token = (deps.token ?? process.env.AGENDA_READ_TOKEN ?? '').trim();
  if (!token) return null;
  if (cache && Date.now() - cache.at < AGENDA_TTL_MS) return cache.extras;
  const fetchImpl = deps.fetchImpl || fetch;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetchImpl(deps.url || AGENDA_URL, {
      signal: ctl.signal,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
        'User-Agent': 'casuconsulto-dashboard' },
    });
    if (!r.ok) return null;
    const body = await r.json();
    if (!body || body.live !== true || !Array.isArray(body.extras)) return null;
    const extras = body.extras.filter((e) => e && typeof e.date === 'string'
      && typeof e.time === 'string' && typeof e.title === 'string');
    cache = { at: Date.now(), extras };
    return extras;
  } catch {
    return null;
  } finally { clearTimeout(t); }
}

function chicagoToday(now) {
  const p = {};
  for (const part of new Intl.DateTimeFormat('en-US', { timeZone: TZ,
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)) {
    p[part.type] = part.value;
  }
  return `${p.year}-${p.month}-${p.day}`;
}

function dateLabel(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d))
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * Standing agenda + extras (live) or snapshot birthdays (fallback).
 * standing: agendaStanding(now) output. snapshotAgenda: KV snapshot
 * agenda. extras: fetchAgendaExtras() result (null = not live).
 * Returns {agenda, live}.
 */
function mergeAgendaExtras(standing, snapshotAgenda, extras, now) {
  if (!extras) {
    const snapToday = snapshotAgenda && Array.isArray(snapshotAgenda.today)
      ? snapshotAgenda.today : [];
    const snapExtras = snapToday.filter((e) =>
      /birthday/i.test(`${e.title} ${e.detail}`));
    return { live: false,
      agenda: { today: [...snapExtras, ...standing.today],
        upcoming: standing.upcoming } };
  }
  const todayIso = chicagoToday(now);
  const seen = new Set(standing.today.map((e) =>
    `${e.time}|${e.title.toLowerCase()}`));
  const todayExtras = extras
    .filter((e) => e.date === todayIso
      && !seen.has(`${e.time}|${e.title.toLowerCase()}`))
    .map((e) => ({ time: e.time, title: e.title, detail: e.detail || '' }));
  const today = [...todayExtras, ...standing.today]
    .sort((a, b) => (a.time === 'All day' ? '' : a.time)
      .localeCompare(b.time === 'All day' ? '' : b.time));
  // upcoming: extras merged into standing by date label order; the
  // trailing Weekly standing entry stays last.
  const weekly = standing.upcoming.filter((e) => e.date === 'Weekly');
  const dated = standing.upcoming.filter((e) => e.date !== 'Weekly')
    .map((e) => ({ ...e, _iso: null }));
  for (const e of extras) {
    if (e.date <= todayIso) continue;
    dated.push({ date: dateLabel(e.date), _iso: e.date,
      title: e.time === 'All day' ? e.title : `${e.title} ${e.time}`,
      detail: e.detail || '' });
  }
  const labelKey = (e) => e._iso || (() => {
    // standing labels are 'Dec 14' within the next 7 days: parse
    // against today's month/year, rolling forward when needed.
    const [mon, day] = e.date.split(' ');
    const months = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
      Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
    const [y, m] = todayIso.split('-').map(Number);
    let year = y;
    if (months[mon] < m - 1) year += 1;
    return `${year}-${String(months[mon] + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  })();
  dated.sort((a, b) => labelKey(a).localeCompare(labelKey(b)));
  const upcoming = dated.slice(0, 7).map(({ _iso, ...e }) => e).concat(weekly);
  return { live: true, agenda: { today, upcoming } };
}


// ---- calendar-canonical (oz, Dec 13 2026) -------------------------------
// Calendar seeded with standing schedule as recurring events; dashboard
// renders today/upcoming from /agenda/events.json at request time.
// Standing computation remains stale fallback only (unprovisioned/down).
const EVENTS_URL = 'https://api.casuconsulto.click/agenda/events.json';
let eventsCache = null;

async function fetchAgendaEvents(deps = {}) {
  const token = (deps.token ?? process.env.AGENDA_READ_TOKEN ?? '').trim();
  if (!token) return null;
  if (eventsCache && Date.now() - eventsCache.at < AGENDA_TTL_MS) {
    return eventsCache.events;
  }
  const fetchImpl = deps.fetchImpl || fetch;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetchImpl(deps.url || EVENTS_URL, {
      signal: ctl.signal,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
        'User-Agent': 'casuconsulto-dashboard' },
    });
    if (!r.ok) return null;
    const body = await r.json();
    if (!body || body.live !== true || !Array.isArray(body.events)) return null;
    const events = body.events.filter((e) => e && typeof e.date === 'string'
      && typeof e.time === 'string' && typeof e.title === 'string');
    eventsCache = { at: Date.now(), events };
    return events;
  } catch { return null; } finally { clearTimeout(t); }
}

function detailOf(e) {
  const bits = [];
  if (e.time !== 'All day' && e.endTime) bits.push(`${e.time}–${e.endTime}`);
  if (e.location) bits.push(e.location);
  if (e.kind === 'birthday') bits.push('Birthday');
  return bits.join(' · ');
}

/** events -> {today, upcoming} in shell shape. CAD prompt stays computed. */
function agendaFromCalendar(events, now) {
  const todayIso = chicagoToday(now);
  const today = [{ time: '12:00', title: 'CAD/PEMS check-in prompt',
    detail: '' }];
  const upcoming = [];
  for (const e of events) {
    if (e.date === todayIso) {
      today.push({ time: e.time, title: e.title, detail: detailOf(e) });
    } else if (e.date > todayIso && upcoming.length < 8) {
      upcoming.push({ date: dateLabel(e.date),
        title: e.time === 'All day' ? e.title : `${e.title} ${e.time}`,
        detail: detailOf(e) });
    }
  }
  today.sort((a, b) => (a.time === 'All day' ? '' : a.time)
    .localeCompare(b.time === 'All day' ? '' : b.time));
  return { today, upcoming };
}

// Bus-plan destinations are env-config keys; calendar events map by
// location/title keywords. Unknown place -> no bus plan (honest, no guess).
const DEST_MATCHERS = [
  { dest: 'bouldin', re: /bouldin/i },
  // cfr before iop: "communities for recovery" must not fall through
  // to any recovery-flavored iop pattern (dec 26 2026 party).
  { dest: 'cfr', re: /communities for recovery|4110 guadalupe|voices of strength/i },
  { dest: 'iop', re: /recovery unplugged|5419 s congress|\biop\b|alumni/i },
];
function travelEventsFromCalendar(events, now) {
  const todayIso = chicagoToday(now);
  const out = [];
  for (const e of events) {
    if (e.date !== todayIso || e.time === 'All day' || !e.endTime) continue;
    const hay = `${e.title} ${e.location || ''}`;
    const m = DEST_MATCHERS.find((d) => d.re.test(hay));
    if (!m) continue;
    out.push({ name: e.title.toLowerCase(), start: e.time,
      end: e.endTime, dest: m.dest });
  }
  // counselor+iop back-to-back same dest: merge contiguous same-dest
  out.sort((a, b) => a.start.localeCompare(b.start));
  const merged = [];
  for (const e of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.dest === e.dest && prev.end >= e.start) {
      prev.end = e.end > prev.end ? e.end : prev.end;
      if (!prev.name.includes(e.name)) prev.name = `${prev.name} + ${e.name}`;
    } else merged.push({ ...e });
  }
  return merged;
}

module.exports = { fetchAgendaExtras, mergeAgendaExtras, AGENDA_URL,
  fetchAgendaEvents, agendaFromCalendar, travelEventsFromCalendar, EVENTS_URL,
  _clearCache: () => { cache = null; eventsCache = null; } };
