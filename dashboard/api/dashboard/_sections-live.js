// api/dashboard/_sections-live.js — request-time sections for the data routes.
//
// Dec 12, 2026 (oz): "the dashboard syncs shouldn't have to happen
// because that stuff should come from the api." Tasks + cadpems went
// live Dec 11; this module takes the remaining snapshot sections that
// have a real source at request time:
//
//   computed (no upstream): profile.dateLabel, updatedAt, streak
//     module + sober/nicotine basics chips (start dates below),
//     agenda standing schedule (IOP/counselor/alumni/Bouldin/CAD
//     prompt), crossword (deterministic daily word-square rotation)
//   fetched: weather module + weather basics chip (NWS api.weather.gov,
//     Austin point; no key), github repos (public GitHub API,
//     ozmos343; latest-commit fields from the public events feed),
//     digest (api.casuconsulto.click/digest/latest.json — editions
//     ingested there by digest-api's publish.py from the digest
//     space; public read, no token server-side or otherwise)
//
// Agenda calendar extras (birthdays + one-offs) fetch from
// api.casuconsulto.click/agenda via _agenda-live.js (ec2 agenda-api
// holds the google oauth refresh token; bearer token server-side).
// Until oz provisions that oauth client the endpoint is honest
// live:false and snapshot extras remain the stale-marked fallback,
// named in snapshotOnly only while not live.
//
// Travel fetches from CapMetro GTFS static + GTFS-RT trip updates
// via _travel-live.js (home/destination stops from the
// DASHBOARD_TRAVEL_CONFIG env var, never this repo); snapshotOnly
// only while that fetch fails or no config is set.
//
// Still snapshot-only, honestly: shared (curated carryover; oz Dec 12:
// out for now, drive is fucked currently). It keeps
// coming from the KV snapshot and is named in
// data.sectionsLive.snapshotOnly so stale is never silent.
//
// Every fetched section falls back to the snapshot value on error and
// is marked stale in data.sectionsLive + X-Dashboard-Sections header
// (set by the routes). In-memory TTL cache per warm instance keeps
// upstream load sane (github unauthenticated is 60 req/hr/ip).
'use strict';

const { fetchTravel } = require('./_travel-live');

const SOBER_START = '2026-09-14'; // day 1
const NICOTINE_START = '2026-11-03'; // day 1
const TZ = 'America/Chicago';
const WEATHER_TTL_MS = 30 * 60 * 1000;
const GITHUB_TTL_MS = 15 * 60 * 1000;
const DIGEST_TTL_MS = 15 * 60 * 1000;
const DIGEST_URL = 'https://api.casuconsulto.click/digest/latest.json';
const FETCH_TIMEOUT_MS = 4000;
const { fetchAgendaExtras, mergeAgendaExtras, fetchAgendaEvents,
  agendaFromCalendar, travelEventsFromCalendar } = require('./_agenda-live');

// 4x4 word squares (rows == cols), rotated by day-of-year.
const WORD_SQUARES = [
  { grid: ['CARD', 'AREA', 'REAR', 'DARE'],
    clues: ['A playing piece — or a greeting in the mail', 'A region or space', 'The back part', 'To challenge — or have the nerve'] },
  { grid: ['BALL', 'AREA', 'LEAD', 'LADY'],
    clues: ['A dance, or a sphere', 'A region or space', 'To go first', 'A woman, politely'] },
  { grid: ['WARM', 'AREA', 'REAL', 'MALE'],
    clues: ['Not cold', 'A region or space', 'Actually existing', 'Not female'] },
  { grid: ['FATE', 'ARID', 'TIDE', 'EDEN'],
    clues: ['Destiny', 'Very dry', 'It comes in and goes out', 'The first garden'] },
];
// note: 4 squares is a thin rotation; growing the list is content work,
// not plumbing — append squares above and rotation picks them up.

function chicagoParts(now) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = {};
  for (const part of fmt.formatToParts(now)) p[part.type] = part.value;
  return p;
}
function dayCount(startIso, now) {
  const p = chicagoParts(now);
  const today = Date.UTC(+p.year, +p.month - 1, +p.day);
  const [y, m, d] = startIso.split('-').map(Number);
  return Math.round((today - Date.UTC(y, m - 1, d)) / 86400000) + 1;
}
// Derived-display task items: stored summary/details in the tasks API
// carry day counts that go stale daily (sober-glance stored 92/42 while
// computed was 96/46, dec 18 2026). Recompute at request time from the
// start dates; stored text never wins. Audit dec 18: sober-glance and
// quit are the only date-derived count summaries in live groups — other
// numbers (tracks, files) are editorial snapshots, not formulas.
function withComputedCounts(data, now = new Date()) {
  const sober = dayCount(SOBER_START, now);
  const nic = dayCount(NICOTINE_START, now);
  const fixItem = (it) => {
    if (!it) return it;
    if (it.id === 'sober-glance') return { ...it,
      summary: `One place for both counts — ${sober} days sober, nicotine-free day ${nic}.`,
      details: `${sober} days sober since Sep 14, 2026 (day 1 Sep 14); nicotine-free day ${nic} since Nov 3, 2026 (day 1 Nov 3).` };
    if (it.id === 'quit') return { ...it, summary: `Day ${nic} nicotine-free.` };
    return it;
  };
  const out = { ...data };
  if (Array.isArray(data.groups)) out.groups = data.groups.map((g) => (
    { ...g, items: (g.items || []).map(fixItem) }));
  if (Array.isArray(data.projects)) out.projects = data.projects.map((pr) => (
    pr && pr.id === 'sober-glance'
      ? { ...pr, where: `One place for both counts — ${sober} days sober, nicotine-free day ${nic}.` }
      : pr));
  return out;
}
function dateLabel(now) {
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(now);
}
function updatedAtLabel(now) {
  const p = chicagoParts(now);
  const tz = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'short' }).formatToParts(now).find((x) => x.type === 'timeZoneName').value;
  return `${dateLabel(now)}, ${p.hour}:${p.minute} ${tz}`;
}

// standing weekly schedule -> agenda {today, upcoming} for the next 7 days.
const STANDING = [
  { dow: 1, time: '17:00', end: '21:00', dest: 'iop', travelName: 'counselor + iop', title: 'Counselor + IOP', detail: 'Mon counselor Tracy 17:00–18:00, then IOP 18:00–21:00 at Recovery Unplugged, 5419 S Congress Ave' },
  { dow: 2, time: '18:00', end: '21:00', dest: 'iop', travelName: 'iop', title: 'IOP', detail: 'Tue IOP 18:00–21:00 at Recovery Unplugged, 5419 S Congress Ave' },
  // alumni dest reuses the IOP destination (same venue/time per the
  // standing detail); correct the config key here if that changes.
  { dow: 3, time: '18:00', end: '21:00', dest: 'iop', travelName: 'recovery unplugged alumni', title: 'Recovery Unplugged alumni', detail: 'Wed alumni meeting, basically IOP time' },
  { dow: 4, time: '18:00', end: '21:00', dest: 'iop', travelName: 'iop', title: 'IOP', detail: 'Thu IOP 18:00–21:00 at Recovery Unplugged, 5419 S Congress Ave' },
  { dow: 6, time: '17:30', end: '18:30', dest: 'bouldin', travelName: 'bouldin group', title: 'Bouldin Group', detail: 'Sat 17:30 at 601 Bouldin Ave — likely home group' },
];
// today's standing events that need a bus plan, for _travel-live.
function travelEventsToday(now) {
  const p = chicagoParts(now);
  const dow = new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay();
  return STANDING.filter((s) => s.dow === dow && s.dest)
    .map((s) => ({ name: s.travelName, start: s.time, end: s.end, dest: s.dest }));
}
function agendaStanding(now) {
  const p = chicagoParts(now);
  const base = new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
  const today = [{ time: '12:00', title: 'CAD/PEMS check-in prompt', detail: 'Daily check-in prompt around noon' }];
  const upcoming = [];
  for (let i = 0; i < 8; i++) {
    const d = new Date(base.getTime() + i * 86400000);
    for (const s of STANDING) {
      if (d.getUTCDay() !== s.dow) continue;
      if (i === 0) today.push({ time: s.time, title: s.title, detail: s.detail });
      else upcoming.push({ date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }), title: `${s.title} ${s.time}`, detail: s.detail });
    }
  }
  today.sort((a, b) => a.time.localeCompare(b.time));
  upcoming.push({ date: 'Weekly', title: 'Standing schedule', detail: 'IOP Mon/Tue/Thu 18:00–21:00 · counselor Mon 17:00–18:00 · alumni Wed · Bouldin Sat 17:30' });
  return { today, upcoming: upcoming.slice(0, 6) };
}

function crosswordFor(now) {
  const p = chicagoParts(now);
  const doy = Math.floor((Date.UTC(+p.year, +p.month - 1, +p.day) - Date.UTC(+p.year, 0, 0)) / 86400000);
  const sq = WORD_SQUARES[doy % WORD_SQUARES.length];
  const clues = sq.clues.map((c, i) => `${i + 1}. ${c}`);
  return { grid: sq.grid, across: clues, down: clues };
}

const cache = {};
async function cachedFetch(key, ttl, fn) {
  const hit = cache[key];
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await fn();
  cache[key] = { at: Date.now(), value };
  return value;
}
async function fetchJson(url, fetchImpl) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetchImpl(url, { signal: ctl.signal, headers: { 'User-Agent': 'casuconsulto-dashboard', Accept: 'application/json',
      ...(url.includes('api.github.com') && process.env.GITHUB_TOKEN
        ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) } });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

// NWS: points -> forecastHourly + forecast. Austin 30.267,-97.743.
async function fetchWeather(fetchImpl) {
  const pts = await fetchJson('https://api.weather.gov/points/30.267,-97.743', fetchImpl);
  const [hourly, daily] = await Promise.all([
    fetchJson(pts.properties.forecastHourly, fetchImpl),
    fetchJson(pts.properties.forecast, fetchImpl),
  ]);
  const nowP = hourly.properties.periods[0];
  const periods = daily.properties.periods.slice(0, 3);
  const detail = [`Now ${nowP.temperature}°F, ${nowP.shortForecast.toLowerCase()} · wind ${nowP.windSpeed}`]
    .concat(periods.map((x) => `${x.name}: ${x.shortForecast.toLowerCase()}, ${x.temperature}°F`)).join(' · ');
  return { kind: 'weather', title: `Austin · ${nowP.temperature}°F, ${nowP.shortForecast.toLowerCase()}`, detail,
    chip: `${nowP.temperature}°F ${nowP.shortForecast.toLowerCase()}` };
}

// GitHub public API: repos by pushed_at + latest push commit per repo
// from the public events feed (commit fields absent when no recent push
// event — snapshot merge fills those per repo in withLiveSections).
async function fetchGithub(fetchImpl) {
  const [repos, events] = await Promise.all([
    fetchJson('https://api.github.com/users/ozmos343/repos?per_page=100&sort=pushed&type=owner', fetchImpl),
    fetchJson('https://api.github.com/users/ozmos343/events/public?per_page=100', fetchImpl).catch(() => []),
  ]);
  const commitByRepo = {};
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev.type !== 'PushEvent' || commitByRepo[ev.repo.name]) continue;
    const c = (ev.payload.commits || []).slice(-1)[0];
    if (c) commitByRepo[ev.repo.name] = { commitMessage: c.message.split('\n')[0], commitHash: c.sha.slice(0, 7),
      commitUrl: `https://github.com/${ev.repo.name}/commit/${c.sha}`, commitAuthor: c.author && c.author.name,
      commitDate: new Date(ev.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: TZ }) };
  }
  return (Array.isArray(repos) ? repos : []).filter((r) => !r.fork).slice(0, 45).map((r) => ({
    name: r.name, url: r.html_url, description: r.description, language: r.language,
    branch: r.default_branch, ...(commitByRepo[r.full_name] || {}),
  }));
}

// Digest editions from digest-api, already in dashboard shape
// {edition, previousEdition, archive}. Shape-checked before use: a
// malformed upstream falls back to the snapshot, marked stale.
async function fetchDigest(fetchImpl) {
  const d = await fetchJson(DIGEST_URL, fetchImpl);
  const ed = d && d.edition;
  if (!ed || typeof ed.date !== 'string' || !Array.isArray(ed.stories) ||
      !Array.isArray(ed.projects) || !Array.isArray(d.archive)) {
    throw new Error('digest upstream shape');
  }
  return { edition: ed, previousEdition: d.previousEdition || null,
    archive: d.archive };
}

/**
 * Merge request-time sections over the KV snapshot.
 * deps: {now, fetchImpl} injectable for tests.
 * Returns {data, live: {weather, github, digest, agendaExtras}}; data.sectionsLive names
 * per-section state + the snapshot-only remainder.
 */
async function withLiveSections(data, deps = {}) {
  const now = deps.now || new Date();
  const fetchImpl = deps.fetchImpl || fetch;
  const out = { ...data };
  const sober = dayCount(SOBER_START, now);
  const nic = dayCount(NICOTINE_START, now);

  out.profile = { ...(data.profile || {}), name: (data.profile && data.profile.name) || 'oz', dateLabel: dateLabel(now) };
  out.updatedAt = updatedAtLabel(now);
  out.crossword = crosswordFor(now);
  // agenda: standing schedule computed; calendar extras live from
  // agenda-api when provisioned, else snapshot birthdays preserved
  // as the stale-marked fallback (see _agenda-live.js).
  const standing = agendaStanding(now);

  // calendar canonical (oz dec 13): events first — bus plan feeds off
  // today's calendar events; standing schedule is stale fallback only.
  const calEvents = deps.calEvents !== undefined ? deps.calEvents
    : await fetchAgendaEvents({ fetchImpl, token: deps.agendaToken });
  const travelEvents = calEvents
    ? travelEventsFromCalendar(calEvents, now) : travelEventsToday(now);
  const [weather, github, digest, agendaExtras, travel] = await Promise.all([
    cachedFetch('weather', WEATHER_TTL_MS, () => fetchWeather(fetchImpl)).catch(() => null),
    cachedFetch('github', GITHUB_TTL_MS, () => fetchGithub(fetchImpl)).catch(() => null),
    cachedFetch('digest', DIGEST_TTL_MS, () => fetchDigest(fetchImpl)).catch(() => null),
    calEvents ? Promise.resolve(null)
      : fetchAgendaExtras({ fetchImpl, token: deps.agendaToken }),
    fetchTravel({ fetchImpl, now, events: travelEvents,
      configRaw: deps.travelConfigRaw, kvDeps: deps.kvDeps }).catch(() => null),
  ]);
  if (digest) out.digest = digest;
  if (travel) out.travel = travel;
  const agendaMerged = calEvents
    ? { live: true, agenda: agendaFromCalendar(calEvents, now) }
    : mergeAgendaExtras(standing, data.agenda, agendaExtras, now);
  out.agenda = agendaMerged.agenda;

  const snapModules = Array.isArray(data.modules) ? data.modules : [];
  out.modules = [
    { kind: 'streak', title: `${sober} days sober`, detail: `${nic} days nicotine-free · the daily log is live` },
    weather ? { kind: weather.kind, title: weather.title, detail: weather.detail }
      : snapModules.find((m) => m.kind === 'weather') || { kind: 'weather', title: 'Austin', detail: 'weather unavailable' },
  ];
  out.basics = [`Sober day ${sober}`, `Nicotine-free day ${nic}`]
    .concat(weather ? [weather.chip] : [])
    .concat(out.agenda.today.filter((e) => e.title !== 'CAD/PEMS check-in prompt' && e.time !== 'All day').map((e) => `${e.title} ${e.time}`))
    .slice(0, 5);

  if (github && github.length) {
    const snapByName = {};
    for (const r of Array.isArray(data.github) ? data.github : []) snapByName[r.name] = r;
    out.github = github.map((r) => ({ ...(snapByName[r.name] || {}), ...r,
      commitMessage: r.commitMessage || (snapByName[r.name] || {}).commitMessage || '',
      commitHash: r.commitHash || (snapByName[r.name] || {}).commitHash || '',
      commitUrl: r.commitUrl || (snapByName[r.name] || {}).commitUrl || r.url,
      commitAuthor: r.commitAuthor || (snapByName[r.name] || {}).commitAuthor || '',
      commitDate: r.commitDate || (snapByName[r.name] || {}).commitDate || '' }));
  }
  out.sectionsLive = {
    fetchedAt: now.toISOString(),
    computed: ['profile', 'updatedAt', 'streak', 'basics', 'crossword',
      ...(calEvents ? [] : ['agenda-standing-fallback'])],
    weather: weather ? 'live' : 'snapshot-stale',
    github: github && github.length ? 'live' : 'snapshot-stale',
    digest: digest ? 'live' : 'snapshot-stale',
    agendaExtras: agendaMerged.live ? 'live' : 'snapshot-stale',
    travel: travel ? 'live' : 'snapshot-stale',
    snapshotOnly: [...(digest ? [] : ['digest']), 'shared',
      ...(travel ? [] : ['travel']),
      ...(agendaMerged.live ? [] : ['agenda-calendar-extras'])],
  };
  return { data: withComputedCounts(out, now), live: { weather: !!weather,
    github: !!(github && github.length), digest: !!digest,
    agendaExtras: agendaMerged.live, travel: !!travel } };
}

module.exports = { withLiveSections, withComputedCounts, dayCount, agendaStanding, crosswordFor, travelEventsToday, WORD_SQUARES, _cache: cache };
