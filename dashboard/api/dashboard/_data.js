// GET /api/dashboard/data — ui -> kv. session cookie (or bearer session).
// consolidated dec 11, 2026: underscore module dispatched by router.js;
// the public url is unchanged (vercel.json rewrite).
// returns the dashboard data object stored at kv key `dashboard:data`,
// with task groups + projects roll-up fetched LIVE from the tasks api
// at request time (Dec 11, 2026 — see _tasks-live.js). the kv snapshot
// still supplies every non-task section; if the tasks api is down the
// snapshot groups are served marked stale (data.tasksLive.live=false,
// X-Dashboard-Tasks: snapshot-stale), never silently as if live.
// CADS/PEMS likewise live-computed per request (Dec 11, 2026 —
// see _cadpems-live.js); snapshot cadpems is fallback only.
// 401 when unauthenticated, 503 when kv is not configured, 502 when kv
// errors, 404 when no data has been ingested yet.

const lib = require('./_lib');
const { withLiveTasks } = require('./_tasks-live');
const { withLiveCadpems } = require('./_cadpems-live');
const { withLiveSections, withComputedCounts } = require('./_sections-live');

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!lib.requireUi(req, res)) return;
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
    return lib.sendJson(res, 200, { ok: true, data: merged });
  } catch (e) {
    return lib.sendError(res, e.status || 502, 'kv unavailable');
  }
};
