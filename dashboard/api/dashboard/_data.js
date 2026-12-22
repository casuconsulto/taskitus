// GET /api/dashboard/data — authed dashboard data.
// session cookie (or bearer session token). 401 when unauthenticated.
//
// dec 18, 2026 (architecture sweep 2+3b): no kv blob dependency. The
// base is synthesized (_base.js) and every section is fetched or
// computed live at request time (tasks, cadpems, weather, github,
// digest, agenda, travel, profile, crossword, streak start dates);
// the stored fallback (dashboard:fallback, legacy dashboard:data)
// only covers upstream outages, stale-marked, and shared comes from
// config/stored override. A wiped or unconfigured store serves live
// data, never 404/503. Counts are client-side from start dates only.

const lib = require('./_lib');
const { loadBaseData } = require('./_base');
const { withLiveTasks } = require('./_tasks-live');
const { withLiveCadpems } = require('./_cadpems-live');
const { withLiveSections } = require('./_sections-live');

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!lib.requireUi(req, res)) return;
  const base = await loadBaseData(lib);
  const data = base.data;
  const [tasks, cadpems, sections] = await Promise.all([
    withLiveTasks(data), withLiveCadpems(data), withLiveSections(data)]);
  const merged = { ...sections.data, groups: tasks.data.groups,
    projects: tasks.data.projects, tasksLive: tasks.data.tasksLive,
    cadpems: cadpems.data.cadpems, cadpemsLive: cadpems.data.cadpemsLive };
  res.setHeader('X-Dashboard-Base', base.source);
  res.setHeader('X-Dashboard-Tasks', tasks.live ? 'live' : 'snapshot-stale');
  res.setHeader('X-Dashboard-Cadpems', cadpems.live ? 'live' : 'snapshot-stale');
  res.setHeader('X-Dashboard-Sections',
    `weather=${sections.live.weather ? 'live' : 'snapshot-stale'},github=${sections.live.github ? 'live' : 'snapshot-stale'},digest=${sections.live.digest ? 'live' : 'snapshot-stale'},agenda=${sections.live.agendaExtras ? 'live' : 'snapshot-stale'},travel=${sections.live.travel ? 'live' : 'snapshot-stale'},affect=${sections.live.affect ? 'live' : 'unavailable'}`);
  return lib.sendJson(res, 200, { ok: true, data: merged });
};
