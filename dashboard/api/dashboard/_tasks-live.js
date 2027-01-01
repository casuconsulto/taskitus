// api/dashboard/_tasks-live.js — live task groups for the data routes.
//
// Dec 11, 2026 (oz): "the data refresh should occur live. when I
// complete a task or otherwise update one you should push the updates
// immediately to the task api rather than waiting to do it daily."
// Task updates already landed in the tasks API immediately; the stale
// layer was this dashboard's KV snapshot, rebuilt daily at 07:00. So
// the snapshot stops being the source for tasks: both data routes
// (authed _data.js, public _view-data.js) fetch task groups live from
// the tasks API at request time, server-side, and merge them over the
// snapshot. The rest of the data object (profile, streaks, agenda,
// basics, crossword, modules, shared, travel, github, digest)
// stays snapshot-refreshed daily. cadpems joined tasks as
// live-computed later on Dec 11, 2026 — see _cadpems-live.js.
//
// The read token (TASKS_READ_TOKEN env, already provisioned on Vercel)
// never leaves the server: it is only an Authorization header on the
// upstream fetch, and the merged payload carries no token material.
// _view-data.js still runs its allowlist scrub over the merged data,
// so dispatch fields / request text never reach the public payload.
//
// Shaping mirrors ~/workspace/dash-refresh/fetch_tasks.py emit()
// exactly (active only, area order, summary prefix stripping, dispatch
// fields passed through). That duplication is deliberate and bounded:
// fetch_tasks.py remains the shaping reference for the morning cron /
// space snapshot, this module for request-time reads. Change one,
// change the other — tests/tasks-live.test.js pins the shape.
//
// Fallback: if the tasks API is unreachable (or the token is missing),
// the snapshot groups are served with data.tasksLive = {live:false,
// stale:true, ...} and an X-Dashboard-Tasks: snapshot-stale header.
// Stale is never served silently as if live.

const { serveSection } = require('./_lkg');

const TASKS_API_URL = 'https://api.casuconsulto.click/tasks';
const AREA_ORDER = ['health', 'recovery', 'music', 'money', 'systems', 'making', 'messages'];
const PREFIX = /^(Low|High) priority — /;
const FETCH_TIMEOUT_MS = 4000;

// tasks api rows -> dash groups, byte-for-byte the fetch_tasks.py
// emit() shape. priority order is the renderer's job (sortByPriority
// in the shell), same as with snapshot groups.
function shapeGroups(tasks) {
  return AREA_ORDER.map((area) => ({
    area: area[0].toUpperCase() + area.slice(1),
    items: (Array.isArray(tasks) ? tasks : [])
      .filter((t) => t && t.area === area && t.state === 'active')
      .map((t) => {
        const item = {
          date: t.source_date || '',
          details: t.details || '',
          headline: t.headline,
          id: t.id,
          request: t.request || '',
          status: t.status,
          summary: String(t.summary || '').replace(PREFIX, ''),
          priority: t.priority || 'none',
          dispatch_state: t.dispatch_state ?? null,
          dispatch_job_id: t.dispatch_job_id ?? null,
          dispatch_report: t.dispatch_report || '',
          dispatch_updated_at: t.dispatch_updated_at ?? null,
        };
        if (t.source) item.source = t.source;
        // counts are client-side from start dates only (oz dec 18,
        // 2026): stored task text carrying a baked count is scrubbed
        // to start-date text here; the shell recomputes at render.
        // mirror: dash-refresh/fetch_tasks.py emit().
        if (item.id === 'sober-glance') {
          item.summary = '';
          item.details = 'sober since Sep 14, 2026 · nicotine-free since Nov 3, 2026';
        } else if (item.id === 'quit') {
          item.summary = 'nicotine-free.';
        }
        return item;
      }),
  }));
}

// Projects in motion roll-up, computed from live groups the same way
// the morning build does (build_data_*.py): every group item except
// Health/Messages, stall lines carried over from the snapshot's
// projects by id (stall text is editorial, not in the tasks store),
// stalled first, then needs_you / working / watching / waiting.
function projectsFromGroups(groups, snapshotProjects) {
  const stallById = new Map(
    (Array.isArray(snapshotProjects) ? snapshotProjects : [])
      .filter((p) => p && p.stall)
      .map((p) => [p.id, p.stall]));
  const bucket = (p) => (p.stall
    ? 0
    : { needs_you: 1, working: 2, watching: 3, waiting: 4 }[p.status] ?? 5);
  const projects = [];
  for (const g of groups) {
    if (g.area === 'Health' || g.area === 'Messages') continue;
    for (const it of g.items) {
      projects.push({
        area: g.area,
        date: it.date || '',
        id: it.id,
        stall: stallById.get(it.id) || null,
        status: it.status,
        title: it.headline,
        where: it.summary,
      });
    }
  }
  // Array.prototype.sort is stable: within a bucket, group order holds.
  return projects.sort((a, b) => bucket(a) - bucket(b));
}

async function fetchLiveGroups(opts = {}) {
  const token = opts.token ?? process.env.TASKS_READ_TOKEN ?? '';
  if (!token) throw new Error('read token not configured');
  const fetchImpl = opts.fetchImpl || fetch;
  const url = opts.url || TASKS_API_URL;
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`tasks api ${res.status}`);
  const body = await res.json();
  if (!body || !Array.isArray(body.tasks)) throw new Error('tasks api bad payload');
  return shapeGroups(body.tasks);
}

// snapshot data -> data with live groups/projects merged over it.
// never throws: on any upstream failure the snapshot is returned
// marked stale. returns { data, live }.
async function withLiveTasks(data, opts = {}) {
  try {
    // last-known-good (oz dec 31, 2026): serve instantly, refresh
    // in background past cadence; fetchImpl injection (tests)
    // bypasses the store.
    const served = opts.fetchImpl
      ? { value: await fetchLiveGroups(opts), state: 'live',
          fetchedAt: new Date().toISOString() }
      : await serveSection('tasks', () => fetchLiveGroups(opts),
          { force: !!opts.forceRefresh, kvDeps: opts.lkgKvDeps });
    if (!served.value) throw new Error(served.error || 'tasks api unreachable');
    const groups = served.value;
    return {
      live: served.state === 'live',
      data: {
        ...data,
        groups,
        projects: projectsFromGroups(groups, data.projects),
        tasksLive: { live: served.state === 'live',
          stale: served.state === 'stale' || undefined,
          fetchedAt: served.fetchedAt },
      },
    };
  } catch (e) {
    // log the reason class only — never the token, never upstream body.
    console.error('tasks-live: falling back to snapshot groups:', e.message);
    return {
      live: false,
      data: {
        ...data,
        tasksLive: {
          live: false,
          stale: true,
          reason: e.message === 'read token not configured'
            ? 'read token not configured'
            : 'tasks api unreachable',
        },
      },
    };
  }
}

module.exports = {
  TASKS_API_URL, AREA_ORDER, shapeGroups, projectsFromGroups,
  fetchLiveGroups, withLiveTasks,
};
