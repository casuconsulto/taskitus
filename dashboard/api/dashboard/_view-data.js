// GET /api/dashboard/view-data — the PUBLIC read-only data route.
// consolidated dec 11, 2026: underscore module dispatched by router.js;
// the public url is unchanged (vercel.json rewrite).
// Dec 10, 2026 (oz correction): /view is a public read-only link —
// NO token, no 401, no session. anyone can fetch this route; that is
// the point. safety comes from the payload, not from auth: this route
// serves a MINIMAL SUBSET of the stored dashboard data — only the
// fields the read-only shell needs to render — and nothing else.
// Stripped, always: the per-item dispatch fields (state / job id /
// report / updated_at), the per-item `request` text (the copy-this-
// and-send-it action affordance), any key starting with `_`, and any
// token / passcode / secret / hash field anywhere in the payload.
// The full data stays behind the passcode gate at /api/dashboard/data;
// dispatch and every other write still require a dashboard session
// (see dispatch.js / dispatch-status.js). 404 when no data has been
// ingested yet, 503 when kv is not configured.
//
// Dec 11, 2026: task groups are fetched LIVE from the tasks api at
// request time (server-side read token, see _tasks-live.js) and merged
// over the kv snapshot BEFORE the allowlist scrub below — the scrub
// is unchanged, so live groups get exactly the same public subset as
// snapshot groups did. snapshot fallback is marked stale, never silent.

const lib = require('./_lib');
const { withLiveTasks } = require('./_tasks-live');
const { withLiveCadpems } = require('./_cadpems-live');
const { withLiveSections, withComputedCounts } = require('./_sections-live');

// field names that must never leave the server in a public payload,
// wherever they appear in the data tree.
const FORBIDDEN_KEYS = new Set([
  'dispatch_state',
  'dispatch_job_id',
  'dispatch_report',
  'dispatch_updated_at',
  'request',
  'token',
  'passcode',
  'secret',
  'hash',
]);

// keep only the listed keys of an object (missing input -> {}).
function pick(obj, keys) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

// recursively drop forbidden keys and any key starting with `_`.
// used for the pass-through sections (digest / travel / cadpems),
// whose inner shapes are owned by their producers.
function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) {
      if (k.startsWith('_') || FORBIDDEN_KEYS.has(k)) continue;
      out[k] = scrub(v[k]);
    }
    return out;
  }
  return v;
}

function publicLeg(leg) {
  if (!leg || typeof leg !== 'object') return leg;
  const out = pick(leg, ['leave', 'arrive', 'route', 'realtime', 'unverified']);
  if (Array.isArray(leg.next)) {
    out.next = leg.next.map((n) => pick(n, ['leave', 'arrive', 'route', 'realtime']));
  }
  return out;
}
function publicTravel(travel) {
  if (!travel || typeof travel !== 'object' || Array.isArray(travel)) return {};
  return {
    date: travel.date,
    items: (Array.isArray(travel.items) ? travel.items : []).map((it) => ({
      name: it.name, start: it.start, end: it.end, place: it.place,
      out: publicLeg(it.out), back: publicLeg(it.back), fallback: it.fallback,
    })),
  };
}

// the public subset: every top-level section the read-only shell
// renders, allowlisted field by field. a field the shell does not
// render does not leave the server.
function publicSubset(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const agenda = data.agenda || {};
  return {
    profile: pick(data.profile, ['name', 'dateLabel']),
    updatedAt: data.updatedAt,
    // liveness marker only — no reason strings, no upstream detail.
    tasksLive: pick(data.tasksLive, ['live', 'stale', 'fetchedAt']),
    cadpemsLive: pick(data.cadpemsLive, ['live', 'stale', 'fetchedAt']),
    sectionsLive: pick(data.sectionsLive, ['fetchedAt', 'weather', 'github', 'digest', 'agendaExtras', 'travel', 'snapshotOnly']),
    groups: (Array.isArray(data.groups) ? data.groups : []).map((g) => ({
      area: g.area,
      tone: g.tone,
      items: (Array.isArray(g.items) ? g.items : []).map((it) => {
        const item = pick(it, ['id', 'headline', 'summary', 'status', 'date', 'details', 'priority']);
        if (it.source) item.source = pick(it.source, ['label', 'url']);
        return item;
      }),
    })),
    agenda: {
      today: (Array.isArray(agenda.today) ? agenda.today : []).map((a) =>
        pick(a, ['time', 'title', 'detail'])),
      upcoming: (Array.isArray(agenda.upcoming) ? agenda.upcoming : []).map((a) =>
        pick(a, ['date', 'title', 'detail'])),
    },
    basics: (Array.isArray(data.basics) ? data.basics : []).filter((s) => typeof s === 'string'),
    crossword: pick(data.crossword, ['grid', 'across', 'down']),
    modules: (Array.isArray(data.modules) ? data.modules : []).map((m) =>
      pick(m, ['kind', 'title', 'detail'])),
    shared: (Array.isArray(data.shared) ? data.shared : []).map((s) =>
      pick(s, ['title', 'detail'])),
    github: (Array.isArray(data.github) ? data.github : []).map((g) =>
      pick(g, ['name', 'url', 'description', 'language', 'branch',
        'commitMessage', 'commitHash', 'commitUrl', 'commitAuthor', 'commitDate'])),
    projects: (Array.isArray(data.projects) ? data.projects : []).map((p) =>
      pick(p, ['id', 'title', 'area', 'status', 'date', 'where', 'stall'])),
    digest: scrub(data.digest || {}),
    // travel is allowlisted field by field, NOT scrubbed through:
    // snapshot travel notes name oz's home stop, and live notes are
    // private-dashboard detail too. Public /view gets times, route,
    // destination place and next departures — never notes, never
    // home-stop detail. (Narrower than the old scrub pass-through.)
    travel: publicTravel(data.travel),

    cadpems: scrub(data.cadpems || {}),
  };
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!lib.kvConfigured()) return lib.sendError(res, 503, 'kv not configured');
  try {
    const raw = await lib.kv('GET', lib.DASHBOARD_DATA_KEY);
    if (raw === null || raw === undefined) {
      return lib.sendError(res, 404, 'no data');
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return lib.sendError(res, 502, 'stored data is not valid json');
    }
    const [tasks, cadpems, sections] = await Promise.all([
      withLiveTasks(data), withLiveCadpems(data), withLiveSections(data)]);
    // computed counts after merge: live task text must not override
    const merged = withComputedCounts({ ...sections.data, groups: tasks.data.groups,
      projects: tasks.data.projects, tasksLive: tasks.data.tasksLive,
      cadpems: cadpems.data.cadpems, cadpemsLive: cadpems.data.cadpemsLive });
    res.setHeader('X-Dashboard-Tasks', tasks.live ? 'live' : 'snapshot-stale');
    res.setHeader('X-Dashboard-Cadpems', cadpems.live ? 'live' : 'snapshot-stale');
    res.setHeader('X-Dashboard-Sections',
      `weather=${sections.live.weather ? 'live' : 'snapshot-stale'},github=${sections.live.github ? 'live' : 'snapshot-stale'},digest=${sections.live.digest ? 'live' : 'snapshot-stale'},agenda=${sections.live.agendaExtras ? 'live' : 'snapshot-stale'},travel=${sections.live.travel ? 'live' : 'snapshot-stale'}`);
    return lib.sendJson(res, 200, { ok: true, data: publicSubset(merged) });
  } catch (e) {
    return lib.sendError(res, e.status || 502, 'kv unavailable');
  }
};

module.exports.publicTravel = publicTravel;
