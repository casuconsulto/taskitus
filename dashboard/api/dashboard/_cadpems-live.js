// api/dashboard/_cadpems-live.js — live CADS/PEMS for the data routes.
//
// Dec 11, 2026 (oz): "cadpems should be live and computed rather
// than pretendered yes." Same pattern as _tasks-live.js: both data
// routes (authed _data.js, public _view-data.js) fetch entries live
// from the cads api at request time and compute the cadpems section
// (entries, measures, range, missed days, per-dimension latest,
// still-open problems ride inside entries) server-side per request.
// The KV snapshot's cadpems becomes fallback only — served marked
// stale (data.cadpemsLive.live=false, X-Dashboard-Cadpems:
// snapshot-stale), never silently as if live. The morning cron /
// dashboard_sync snapshot is no longer the cadpems source; it only
// refreshes the fallback copy (and the space surface, which cannot
// fetch server-side).
//
// Why: a problem closed at 18:24 (TextNow->Mint port) still showed
// open on the dashboard until the next snapshot refresh. Live fetch
// makes closes, new check-ins, and the ⏭️ skip series show at once.
//
// The cads api reads are public (oz's numbers are public by his own
// call; writes are bearer-gated upstream), so no token is needed or
// carried here. _view-data.js still runs its allowlist scrub over
// the merged payload — cadpems was already public there (entries,
// notes, problems), and the battery's positive scores are the same
// category of public number, so exposure does not widen.
//
// Dec 16, 2026: the battery (cads-api SPEC.md) — eight dimensions,
// four negative + four positive inverses. Entries normalized to:
// scores {all eight, canonical; Discontent, legacy Skip accepted},
// CADS legacy four + Discontent (Skip kept for old consumers),
// CAD legacy three, PEMS always an object, everything else
// (process, note, problems, *_context keys) passed through verbatim.
// Null = unmeasured (historical positives, pre-Dec-11 discontent):
// a gap, never a zero.

const { serveSection } = require('./_lkg');

const CADS_API_URL = 'https://api.casuconsulto.click/cads/entries.json';
const FETCH_TIMEOUT_MS = 4000;
const DIMENSIONS = ['Cravings', 'Anxiety', 'Depression', 'Discontent',
  'Satisfaction', 'Comfort', 'Inspiration', 'Contentment'];

function isScore(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// one api entry -> snapshot-shaped entry (renderer contract).
function shapeEntry(e) {
  const scores = (e && e.scores) || {};
  const cads = (e && e.CADS) || {};
  const pick = (...vals) => {
    for (const v of vals) if (isScore(v)) return v;
    return null;
  };
  const out = { ...e };
  out.scores = {
    Cravings: pick(scores.Cravings, cads.Cravings),
    Anxiety: pick(scores.Anxiety, cads.Anxiety),
    Depression: pick(scores.Depression, cads.Depression),
    // discontent was "skip" Dec 11-14, 2026; null before it existed.
    Discontent: pick(scores.Discontent, cads.Discontent, cads.Skip),
    // positives null for all pre-battery history — gaps, not zeros.
    Satisfaction: pick(scores.Satisfaction, cads.Satisfaction),
    Comfort: pick(scores.Comfort, cads.Comfort),
    Inspiration: pick(scores.Inspiration, cads.Inspiration),
    Contentment: pick(scores.Contentment, cads.Contentment),
  };
  out.CADS = {
    Cravings: out.scores.Cravings,
    Anxiety: out.scores.Anxiety,
    Depression: out.scores.Depression,
    Skip: out.scores.Discontent,
    Discontent: out.scores.Discontent,
  };
  out.CAD = {
    Cravings: out.scores.Cravings,
    Anxiety: out.scores.Anxiety,
    Depression: out.scores.Depression,
  };
  if (!out.PEMS || typeof out.PEMS !== 'object') out.PEMS = {};
  return out;
}

// YYYY-MM-DD -> next day's YYYY-MM-DD (utc math, dates are plain).
function nextDay(d) {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

// api payload {entries, measures} -> computed cadpems section.
function shapeCadpems(payload) {
  const entries = (Array.isArray(payload && payload.entries)
    ? payload.entries : [])
    .filter((e) => e && typeof e.date === 'string')
    .map(shapeEntry)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const measures = (payload && payload.measures) || {};
  if (!entries.length) {
    return { entries, measures, range: null, missed: [], latest: {},
      source: 'cads-api-live' };
  }
  const start = entries[0].date;
  const end = entries[entries.length - 1].date;
  const have = new Set(entries.map((e) => e.date));
  const missed = [];
  for (let d = start; d <= end; d = nextDay(d)) {
    if (!have.has(d)) missed.push(d);
  }
  // per-dimension latest: a partial entry (e.g. ✨-only) updates
  // only its own dimension, same as the api's /latest.json.
  const latest = {};
  for (const dim of DIMENSIONS) {
    let found = null;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (isScore(entries[i].scores[dim])) { found = entries[i]; break; }
    }
    latest[dim] = found
      ? { value: found.scores[dim],
          timestamp: found.timestamp || null, date: found.date }
      : { value: null, timestamp: null, date: null };
  }
  return {
    entries,
    measures,
    range: { start, end },
    missed,
    latest,
    source: 'cads-api-live',
  };
}

async function fetchLiveCadpems(opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const url = opts.url || CADS_API_URL;
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      // the api sends s-maxage=300; live means live — ask caches
      // to revalidate rather than serving a 5-minute-old section.
      headers: { 'Cache-Control': 'no-cache' },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`cads api ${res.status}`);
  const body = await res.json();
  if (!body || !Array.isArray(body.entries)) {
    throw new Error('cads api bad payload');
  }
  return shapeCadpems(body);
}

// snapshot data -> data with live cadpems merged over it.
// never throws: on upstream failure the snapshot section is
// returned marked stale. returns { data, live }.
async function withLiveCadpems(data, opts = {}) {
  try {
    // last-known-good (oz dec 31, 2026), same seam as tasks.
    const served = opts.fetchImpl
      ? { value: await fetchLiveCadpems(opts), state: 'live',
          fetchedAt: new Date().toISOString() }
      : await serveSection('cadpems', () => fetchLiveCadpems(opts),
          { force: !!opts.forceRefresh, kvDeps: opts.lkgKvDeps });
    if (!served.value) throw new Error(served.error || 'cads api unreachable');
    return {
      live: served.state === 'live',
      data: {
        ...data,
        cadpems: served.value,
        cadpemsLive: { live: served.state === 'live',
          stale: served.state === 'stale' || undefined,
          fetchedAt: served.fetchedAt },
      },
    };
  } catch (e) {
    console.error('cadpems-live: falling back to snapshot:', e.message);
    return {
      live: false,
      data: {
        ...data,
        cadpemsLive: {
          live: false,
          stale: true,
          reason: 'cads api unreachable',
        },
      },
    };
  }
}

module.exports = {
  CADS_API_URL, DIMENSIONS, shapeEntry, shapeCadpems,
  fetchLiveCadpems, withLiveCadpems,
};
