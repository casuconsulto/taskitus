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
// (see dispatch.js / dispatch-status.js). dec 18, 2026: no kv blob
// dependency — base synthesized (_base.js), sections live; a wiped
// store still serves this route (never 404/503 for missing data).
//
// Dec 11, 2026: task groups are fetched LIVE from the tasks api at
// request time (server-side read token, see _tasks-live.js) and merged
// over the kv snapshot BEFORE the allowlist scrub below — the scrub
// is unchanged, so live groups get exactly the same public subset as
// snapshot groups did. snapshot fallback is marked stale, never silent.

const lib = require('./_lib');
const { loadBaseData } = require('./_base');
const { withLiveTasks } = require('./_tasks-live');
const { withLiveCadpems } = require('./_cadpems-live');
const { withLiveSections } = require('./_sections-live');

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

// per-bus legs (oz dec 24, 2026): route/depart/arrive/board/alight/
// realtime only. board/alight labels are already home-stop-safe from
// _travel-live.js ("home stop", never the name); note still excluded.
function publicJourneyLegs(legs) {
  if (!Array.isArray(legs)) return undefined;
  return legs.map((l) => pick(l, ['route', 'depart', 'arrive', 'board', 'alight', 'realtime']));
}
function publicLeg(leg) {
  if (!leg || typeof leg !== 'object') return leg;
  const out = pick(leg, ['leave', 'arrive', 'route', 'realtime', 'unverified']);
  const legs = publicJourneyLegs(leg.legs);
  if (legs) out.legs = legs;
  if (Array.isArray(leg.next)) {
    out.next = leg.next.map((n) => {
      const p = pick(n, ['leave', 'arrive', 'route', 'realtime']);
      const nl = publicJourneyLegs(n && n.legs);
      if (nl) p.legs = nl;
      return p;
    });
  }
  return out;
}
// canonical travel contract (specs/canonical-travel.md slice 1):
// chains/return_chain allowlisted field by field like the legacy
// legs; chain note stays server-side, same as leg notes.
function publicChainLegs(legs) {
  if (!Array.isArray(legs)) return undefined;
  return legs.map((l) => pick(l, ['mode', 'route', 'depart', 'arrive', 'from', 'to', 'realtime']));
}
function publicChain(chain) {
  if (!chain || typeof chain !== 'object') return undefined;
  const out = pick(chain, ['leave', 'arrive_at', 'slack_min', 'realtime',
    'pattern_id', 'score']);
  if (chain.components && typeof chain.components === 'object')
    out.components = pick(chain.components, ['slack_min', 'late_min',
      'duration_min', 'transfers', 'walk_min', 'longest_wait_min',
      'recovery_min', 'preference']);
  if (Array.isArray(chain.reasons))
    out.reasons = chain.reasons.filter((r) => typeof r === 'string');
  const legs = publicChainLegs(chain.legs);
  if (legs) out.legs = legs;
  return out;
}
function publicTravel(travel) {
  if (!travel || typeof travel !== 'object' || Array.isArray(travel)) return {};
  return {
    date: travel.date,
    generated_at: travel.generated_at,
    source: travel.source,
    items: (Array.isArray(travel.items) ? travel.items : []).map((it) => {
      const item = {
        name: it.name, start: it.start, end: it.end, place: it.place,
        destination_id: it.destination_id, generated_at: it.generated_at,
        source: it.source,
        chains: Array.isArray(it.chains) ? it.chains.map(publicChain) : undefined,
        chosen: it.chosen,
        out: publicLeg(it.out), back: publicLeg(it.back), fallback: it.fallback,
      };
      // return_chain omitted cleanly when the end time is unknown.
      if (it.return_chain) item.return_chain = publicChain(it.return_chain);
      if (Array.isArray(it.return_chains))
        item.return_chains = it.return_chains.map(publicChain);
      return item;
    }),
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
    sectionsLive: pick(data.sectionsLive, ['fetchedAt', 'weather', 'github', 'digest', 'agendaExtras', 'travel', 'snapshotOnly', 'freshness']),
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
    // soberStart/nicotineStart ride along: counts are computed
    // client-side from start dates only (oz dec 18, 2026).
    modules: (Array.isArray(data.modules) ? data.modules : []).map((m) =>
      pick(m, ['kind', 'title', 'detail', 'soberStart', 'nicotineStart'])),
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
    // destination place, per-bus leg times and next departures —
    // never notes, never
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
  const base = await loadBaseData(lib);
  const data = base.data;
  const [tasks, cadpems, sections] = await Promise.all([
    // includeAffect:false — tacitus affect readout is authed-only
    // (track-1 shadow, dec 21 2026); the public route does not even
    // fetch it, and publicSubset has no affect field to carry it.
    withLiveTasks(data), withLiveCadpems(data),
    withLiveSections(data, { includeAffect: false })]);
  const merged = { ...sections.data, groups: tasks.data.groups,
    projects: tasks.data.projects, tasksLive: tasks.data.tasksLive,
    cadpems: cadpems.data.cadpems, cadpemsLive: cadpems.data.cadpemsLive };
  res.setHeader('X-Dashboard-Base', base.source);
  res.setHeader('X-Dashboard-Tasks', tasks.live ? 'live' : 'snapshot-stale');
  res.setHeader('X-Dashboard-Cadpems', cadpems.live ? 'live' : 'snapshot-stale');
  res.setHeader('X-Dashboard-Sections',
    `weather=${sections.live.weather ? 'live' : 'snapshot-stale'},github=${sections.live.github ? 'live' : 'snapshot-stale'},digest=${sections.live.digest ? 'live' : 'snapshot-stale'},agenda=${sections.live.agendaExtras ? 'live' : 'snapshot-stale'},travel=${sections.live.travel ? 'live' : 'snapshot-stale'}`);
  return lib.sendJson(res, 200, { ok: true, data: publicSubset(merged) });
};

module.exports.publicTravel = publicTravel;
module.exports.publicSubset = publicSubset;
