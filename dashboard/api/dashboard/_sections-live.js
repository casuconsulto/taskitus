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
//     casuconsulto org + ozmos343 profile repo since the Dec 19, 2026
//     transfer; latest-commit fields from the public events feeds),
//     digest (api.casuconsulto.click/digest/latest.json — editions
//     ingested there by digest-api's publish.py from the digest
//     space; public read, no token server-side or otherwise),
//     affect (api.casuconsulto.click/affect/readout.json — tacitus
//     track-1 shadow readout, casu src/affect.js; AUTHED data route
//     only, deps.includeAffect=false on the public view route so the
//     public payload never carries it and never even fetches it)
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
// shared (curated carryover) is config/stored-override since dec 18,
// 2026 (_base.js + shared.json), not snapshot — it passes through
// from the base data and is no longer named snapshotOnly.
//
// Every fetched section falls back to the snapshot value on error and
// is marked stale in data.sectionsLive + X-Dashboard-Sections header
// (set by the routes). In-memory TTL cache per warm instance keeps
// upstream load sane (github unauthenticated is 60 req/hr/ip).
'use strict';

const { fetchTravel } = require('./_travel-live');
const { serveSection, _resetForTest: _resetLkg } = require('./_lkg');

// Start dates are the ONLY count data the server sends (oz dec 18 2026:
// counts are computed client-side in the browser at render, never
// recomputed or changed server-side). Edit a start date here / in the
// shell constants and every display follows.
const SOBER_START = '2026-09-14'; // day 1
const NICOTINE_START = '2026-11-03'; // day 1
const TZ = 'America/Chicago';
const WEATHER_TTL_MS = 30 * 60 * 1000;
const GITHUB_TTL_MS = 15 * 60 * 1000;
const DIGEST_TTL_MS = 15 * 60 * 1000;
const DIGEST_URL = 'https://api.casuconsulto.click/digest/latest.json';
const AFFECT_TTL_MS = 5 * 60 * 1000;
const AFFECT_URL = 'https://api.casuconsulto.click/affect/readout.json';
// fixed display order (spec readout surfaces, oz dec 21 2026);
// unexamined_agreement displays as "agreement".
const AFFECT_DIMS = ['uncertainty', 'friction', 'staleness', 'load',
  'momentum', 'unexamined_agreement'];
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
  { dow: 1, time: '17:00', end: '21:00', dest: 'iop', travelName: 'counselor + iop', title: 'Counselor + IOP', detail: 'Tracy 17:00–18:00 · IOP 18:00–21:00 · 5419 S Congress Ave' },
  { dow: 2, time: '18:00', end: '21:00', dest: 'iop', travelName: 'iop', title: 'IOP', detail: '5419 S Congress Ave' },
  // alumni dest reuses the IOP destination (same venue/time per the
  // standing detail); correct the config key here if that changes.
  { dow: 3, time: '18:00', end: '21:00', dest: 'iop', travelName: 'recovery unplugged alumni', title: 'Recovery Unplugged alumni', detail: '5419 S Congress Ave' },
  { dow: 4, time: '18:00', end: '21:00', dest: 'iop', travelName: 'iop', title: 'IOP', detail: '5419 S Congress Ave' },
  { dow: 6, time: '17:30', end: '18:30', dest: 'bouldin', travelName: 'bouldin group', title: 'Bouldin Group', detail: '601 Bouldin Ave' },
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
  const today = [{ time: '12:00', title: 'CAD/PEMS check-in prompt', detail: '' }];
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
  // Dec 19, 2026: 87 repos transferred ozmos343 -> casuconsulto org;
  // only the ozmos343 profile repo remains under the user. Fetch both
  // or the live list collapses to that one profile repo.
  const [orgRepos, userRepos, orgEvents, userEvents] = await Promise.all([
    fetchJson('https://api.github.com/orgs/casuconsulto/repos?per_page=100&sort=pushed&type=public', fetchImpl),
    fetchJson('https://api.github.com/users/ozmos343/repos?per_page=100&sort=pushed&type=owner', fetchImpl).catch(() => []),
    fetchJson('https://api.github.com/orgs/casuconsulto/events?per_page=100', fetchImpl).catch(() => []),
    fetchJson('https://api.github.com/users/ozmos343/events/public?per_page=100', fetchImpl).catch(() => []),
  ]);
  const repos = [...(Array.isArray(orgRepos) ? orgRepos : []),
    ...(Array.isArray(userRepos) ? userRepos : [])]
    .filter((r) => !r.private)
    .sort((a, b) => String(b.pushed_at || '').localeCompare(String(a.pushed_at || '')));
  const events = [...(Array.isArray(orgEvents) ? orgEvents : []),
    ...(Array.isArray(userEvents) ? userEvents : [])];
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

// Affect readout (track-1 slice B, shadow only): tacitus state from
// casu, mechanism-generated. Shape-checked hard — a malformed or
// unreachable upstream is "state unavailable, last read <time|never>",
// never fake numbers and never the snapshot (pet-battery rule).
// lastAffectRead survives across requests on a warm instance purely
// so the unavailable line can name when state was last actually read.
let lastAffectReadAt = null;
function affectLabel(dim) {
  return dim === 'unexamined_agreement' ? 'agreement' : dim;
}
// threshold crossings, named (spec: >=60 named; agreement 30-60 is
// its own band). arrows + words, never color alone (protanomaly).
function affectCrossings(pct) {
  const out = [];
  for (const dim of AFFECT_DIMS) {
    if (pct[dim] >= 60) {
      out.push({ dim, label: affectLabel(dim), percent: pct[dim],
        band: '>=60', text: `${affectLabel(dim)} ${pct[dim]}%\u2191 \u226560% rule in force` });
    } else if (dim === 'unexamined_agreement' && pct[dim] >= 30) {
      out.push({ dim, label: 'agreement', percent: pct[dim],
        band: '30-60', text: `agreement ${pct[dim]}%\u2191 30\u201360% band: agreement must carry evidence` });
    }
  }
  return out;
}
async function fetchAffect(fetchImpl, now) {
  const d = await fetchJson(AFFECT_URL, fetchImpl);
  const pct = d && d.percentages;
  const genMs = d && Date.parse(d.generated_at);
  if (!d || !pct || !Number.isFinite(genMs) ||
      !AFFECT_DIMS.every((dim) => Number.isFinite(pct[dim]) &&
        pct[dim] >= 0 && pct[dim] <= 100)) {
    throw new Error('affect upstream shape');
  }
  const percentages = {};
  const dimensions = {};
  for (const dim of AFFECT_DIMS) {
    percentages[dim] = Math.round(pct[dim]);
    const src = (d.dimensions && d.dimensions[dim]) || {};
    dimensions[dim] = { percent: percentages[dim],
      evidence: Number.isFinite(src.evidence) ? src.evidence : null,
      confidence: typeof src.confidence === 'string' ? src.confidence : null };
  }
  const staleAfter = Number.isFinite(d.stale_after_seconds) &&
    d.stale_after_seconds > 0 ? d.stale_after_seconds : 3600;
  lastAffectReadAt = new Date(genMs).toISOString();
  return {
    available: true,
    // shadow is the chassis mode, carried through verbatim: the dash
    // labels it, never upgrades it. baseline through 2027-01-05.
    mode: typeof d.mode === 'string' ? d.mode : 'shadow',
    shadow: d.shadow !== false,
    generatedAt: lastAffectReadAt,
    staleAfterSeconds: staleAfter,
    stale: now.getTime() - genMs > staleAfter * 1000,
    percentages, dimensions,
    crossings: affectCrossings(percentages),
    rulesInForce: Array.isArray(d.rules_in_force)
      ? d.rules_in_force.filter((r) => typeof r === 'string') : [],
    eventsConsidered: Number.isFinite(d.events_considered)
      ? d.events_considered : null,
    note: typeof d.note === 'string' ? d.note : null,
    lastReadAt: lastAffectReadAt,
  };
}
function affectUnavailable() {
  return { available: false, shadow: true, mode: 'shadow',
    percentages: null, dimensions: null, crossings: [],
    generatedAt: null, stale: false,
    lastReadAt: lastAffectReadAt };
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

  out.profile = { ...(data.profile || {}), name: (data.profile && data.profile.name) || 'oz', dateLabel: dateLabel(now) };
  out.updatedAt = updatedAtLabel(now);
  out.crossword = crosswordFor(now);
  // agenda: standing schedule computed; calendar extras live from
  // agenda-api when provisioned, else snapshot birthdays preserved
  // as the stale-marked fallback (see _agenda-live.js).
  const standing = agendaStanding(now);

  // last-known-good serving (oz dec 31, 2026): slow sections refresh
  // periodically in background (warmer + stale-triggered revalidate)
  // into a persistent store; page load serves last-known-good with
  // its timestamp and never blocks on a producer. deps.forceRefresh:
  // true | 'all' | section name — refresh on demand, awaited.
  // deps.calEvents (tests) bypasses the agenda producer entirely.
  const force = (name) => deps.forceRefresh === true
    || deps.forceRefresh === 'all' || deps.forceRefresh === name;
  const serve = (name, producer) => serveSection(name, producer,
    { now: now.getTime(), force: force(name), kvDeps: deps.lkgKvDeps });
  const includeAffect = deps.includeAffect !== false;

  const agendaProducer = async () => {
    const calEvents = deps.calEvents !== undefined ? deps.calEvents
      : await fetchAgendaEvents({ fetchImpl, token: deps.agendaToken });
    if (calEvents) {
      return { live: true, agenda: agendaFromCalendar(calEvents, now),
        travelEvents: travelEventsFromCalendar(calEvents, now) };
    }
    const extras = await fetchAgendaExtras(
      { fetchImpl, token: deps.agendaToken });
    const merged = mergeAgendaExtras(standing, data.agenda, extras, now);
    // standing fallback is a real answer but not a live one; only
    // store it as last-good when calendar extras actually landed,
    // else throw so any previous live agenda keeps serving labeled.
    if (!merged.live) throw new Error('agenda calendar unavailable');
    return { live: true, agenda: merged.agenda,
      travelEvents: travelEventsToday(now) };
  };
  const agendaServed = deps.calEvents !== undefined && !deps.lkgKvDeps
    ? { value: await agendaProducer().catch(() => null),
        fetchedAt: now.toISOString(), state: 'live' }
    : await serve('agenda', agendaProducer);
  const agendaMerged = agendaServed.value
    ? { live: agendaServed.state === 'live', agenda: agendaServed.value.agenda }
    : mergeAgendaExtras(standing, data.agenda, null, now);
  const travelEvents = agendaServed.value
    ? agendaServed.value.travelEvents : travelEventsToday(now);

  const [weatherS, githubS, digestS, travelS, affectS] = await Promise.all([
    serve('weather', () => fetchWeather(fetchImpl)),
    serve('github', () => fetchGithub(fetchImpl)),
    serve('digest', () => fetchDigest(fetchImpl)),
    // travel producer budget 30s: cold GTFS index build runs here in
    // background/warmer, never on the page-load path (lkg serves).
    serve('travel', async () => {
      const t = await fetchTravel({ fetchImpl, now, events: travelEvents,
        configRaw: deps.travelConfigRaw, kvDeps: deps.kvDeps,
        budgetMs: 30000 });
      if (!t) throw new Error('travel unavailable');
      return t;
    }),
    includeAffect
      ? serve('affect', () => fetchAffect(fetchImpl, now))
      : Promise.resolve({ value: null, fetchedAt: null, state: 'unavailable' }),
  ]);
  const weather = weatherS.value;
  const github = githubS.value;
  const digest = digestS.value;
  const travel = travelS.value;
  const affect = affectS.value;
  const freshness = {
    weather: { state: weatherS.state, fetchedAt: weatherS.fetchedAt },
    github: { state: githubS.state, fetchedAt: githubS.fetchedAt },
    digest: { state: digestS.state, fetchedAt: digestS.fetchedAt },
    agenda: { state: agendaServed.state, fetchedAt: agendaServed.fetchedAt },
    travel: { state: travelS.state, fetchedAt: travelS.fetchedAt },
    ...(includeAffect
      ? { affect: { state: affectS.state, fetchedAt: affectS.fetchedAt } }
      : {}),
  };
  if (digest) out.digest = digest;
  if (includeAffect) {
    // stale recomputed at merge: the TTL cache must not keep a
    // readout looking fresh past its own stale_after_seconds.
    out.affect = affect
      ? { ...affect, stale: now.getTime() - Date.parse(affect.generatedAt) >
          affect.staleAfterSeconds * 1000 }
      : affectUnavailable();
  } else {
    delete out.affect; // public route: not fetched, not carried, ever
  }
  if (travel) out.travel = travel;
  out.agenda = agendaMerged.agenda;

  const snapModules = Array.isArray(data.modules) ? data.modules : [];
  out.modules = [
    { kind: 'streak', title: 'days sober', detail: '', soberStart: SOBER_START, nicotineStart: NICOTINE_START },
    weather ? { kind: weather.kind, title: weather.title, detail: weather.detail }
      : snapModules.find((m) => m.kind === 'weather') || { kind: 'weather', title: 'Austin', detail: 'weather unavailable' },
  ];
  out.basics = [] // sober/nicotine chips are prepended client-side from start dates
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
      ...(agendaServed.value ? [] : ['agenda-standing-fallback'])],
    // per-section last-known-good state + timestamp (oz dec 31):
    // live = within cadence, stale = serving last-good past cadence
    // (refresh running/failed), unavailable = never fetched.
    freshness,
    weather: weather ? freshness.weather.state : 'snapshot-stale',
    github: github && github.length ? freshness.github.state : 'snapshot-stale',
    digest: digest ? freshness.digest.state : 'snapshot-stale',
    agendaExtras: agendaMerged.live ? 'live'
      : agendaServed.value ? 'stale' : 'snapshot-stale',
    travel: travel ? freshness.travel.state : 'snapshot-stale',
    ...(includeAffect
      ? { affect: affect ? (out.affect.stale ? 'live-stale' : 'live') : 'unavailable' }
      : {}),
    snapshotOnly: [...(digest ? [] : ['digest']),
      ...(travel ? [] : ['travel']),
      ...(agendaMerged.live ? [] : ['agenda-calendar-extras'])],
  };
  return { data: out, live: { weather: !!weather,
    github: !!(github && github.length), digest: !!digest,
    agendaExtras: agendaMerged.live, travel: !!travel,
    affect: !!affect } };
}

module.exports = { withLiveSections, _resetLkg, SOBER_START, NICOTINE_START, agendaStanding, crosswordFor, travelEventsToday, WORD_SQUARES, AFFECT_DIMS, affectCrossings, _cache: cache,
  _resetAffect: () => { lastAffectReadAt = null; delete cache.affect; } };
