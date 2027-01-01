// GET /api/dashboard/producer-feed?scope=authed|public — scoped producer
// feed for the dashboard-grammar canonical instance (dec 29, 2026 flip).
// bearer DASHBOARD_PRODUCER_TOKEN (timing-safe, env only, never logged).
// scope=authed: same shaping as /data (affect, request, dispatch fields,
// travel notes included). scope=public: same shaping as /view-data —
// affect is not even fetched, allowlist subset only. the grammar public
// view therefore never receives authed material to scrub; its own scrub
// is a second layer. liveness rides in meta + X-Dashboard-* headers,
// same words as the data routes.

'use strict';

const lib = require('./_lib');
const { loadBaseData } = require('./_base');
const { withLiveTasks } = require('./_tasks-live');
const { withLiveCadpems } = require('./_cadpems-live');
const { withLiveSections } = require('./_sections-live');
const { publicSubset } = require('./_view-data');

function authedProducer(req) {
  const token = process.env.DASHBOARD_PRODUCER_TOKEN || '';
  if (!token) return false;
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  return lib.timingSafeEqual(auth.slice(7).trim(), token);
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!process.env.DASHBOARD_PRODUCER_TOKEN) {
    return lib.sendError(res, 503, 'producer feed not configured');
  }
  if (!authedProducer(req)) return lib.sendError(res, 401, 'unauthorized');
  const scope = (req.query && req.query.scope) || 'authed';
  if (scope !== 'authed' && scope !== 'public') {
    return lib.sendError(res, 400, 'scope must be authed or public');
  }
  // ?refresh=1|all|<section> — refresh on demand / warmer tick
  // (oz dec 31, 2026): producers run awaited, last-known-good
  // updates, response carries the fresh values. plain GET serves
  // last-known-good immediately.
  const refresh = (req.query && req.query.refresh) || '';
  const forceRefresh = refresh === '1' || refresh === 'all' ? 'all'
    : refresh || false;
  const base = await loadBaseData(lib);
  const data = base.data;
  const [tasks, cadpems, sections] = await Promise.all([
    withLiveTasks(data, { forceRefresh: !!forceRefresh }),
    withLiveCadpems(data, { forceRefresh: !!forceRefresh }),
    withLiveSections(data, { includeAffect: scope === 'authed',
      forceRefresh })]);
  const merged = { ...sections.data, groups: tasks.data.groups,
    projects: tasks.data.projects, tasksLive: tasks.data.tasksLive,
    cadpems: cadpems.data.cadpems, cadpemsLive: cadpems.data.cadpemsLive };
  const meta = {
    scope,
    base: base.source,
    fetchedAt: new Date().toISOString(),
    tasks: tasks.live ? 'live' : 'snapshot-stale',
    cadpems: cadpems.live ? 'live' : 'snapshot-stale',
    sections: {
      weather: sections.live.weather ? 'live' : 'snapshot-stale',
      github: sections.live.github ? 'live' : 'snapshot-stale',
      digest: sections.live.digest ? 'live' : 'snapshot-stale',
      agenda: sections.live.agendaExtras ? 'live' : 'snapshot-stale',
      travel: sections.live.travel ? 'live' : 'snapshot-stale',
      ...(scope === 'authed'
        ? { affect: sections.live.affect ? 'live' : 'unavailable' } : {}),
    },
    freshness: sections.data.sectionsLive.freshness || null,
  };
  res.setHeader('X-Dashboard-Producer-Scope', scope);
  res.setHeader('X-Dashboard-Tasks', meta.tasks);
  res.setHeader('X-Dashboard-Cadpems', meta.cadpems);
  return lib.sendJson(res, 200, {
    ok: true,
    meta,
    data: scope === 'public' ? publicSubset(merged) : merged,
  });
};

module.exports._test = { authedProducer };
