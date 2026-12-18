// POST /api/dashboard/ingest — refresh job -> last-good fallback.
// bearer refresh token. body: a plain json object, partial allowed.
//
// dec 18, 2026 (architecture sweep 2+3b): ingest no longer replaces
// a dashboard:data blob the routes depend on (they synthesize the
// base and fetch live; see _base.js). The payload shallow-merges
// per-section over dashboard:fallback — the outage cover only — and
// a `shared` array additionally writes the dashboard:shared
// override row (`shared: null` clears it back to shared.json
// config). Baked count text is scrubbed on the way in: counts are
// client-side from soberStart/nicotineStart only.
// 401 bad token, 400 invalid body, 413 over 1 MB, 503 store not
// configured (writes honestly need a store; reads do not), 502
// store errors.

const lib = require('./_lib');
const { mergeFallback } = require('./_base');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!lib.requireRefresh(req, res)) return;
  if (!lib.kvConfigured()) return lib.sendError(res, 503, 'kv not configured');

  let body;
  try {
    body = await lib.readJson(req, lib.MAX_DASHBOARD_BODY_BYTES);
  } catch (e) {
    return lib.sendError(res, e.status || 400, 'invalid json');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return lib.sendError(res, 400, 'body must be a json object');
  }

  try {
    const [fbRaw, legacyRaw] = await lib.kvPipeline([
      ['GET', lib.DASHBOARD_FALLBACK_KEY],
      ['GET', lib.DASHBOARD_DATA_KEY],
    ]);
    let previous = null;
    for (const raw of [fbRaw, legacyRaw]) {
      if (raw === null || raw === undefined) continue;
      try { previous = JSON.parse(raw); break; } catch { /* keep looking */ }
    }
    const { shared, ...rest } = body;
    const merged = mergeFallback(previous, rest);
    const commands = [['SET', lib.DASHBOARD_FALLBACK_KEY, JSON.stringify(merged)]];
    const stored = ['fallback'];
    if (Array.isArray(shared)) {
      commands.push(['SET', lib.DASHBOARD_SHARED_KEY, JSON.stringify(shared)]);
      stored.push('shared');
    } else if (shared === null) {
      commands.push(['DEL', lib.DASHBOARD_SHARED_KEY]);
      stored.push('shared-cleared');
    }
    await lib.kvPipeline(commands);
    return lib.sendJson(res, 200, { ok: true, stored });
  } catch (e) {
    return lib.sendError(res, e.status || 502, 'kv unavailable');
  }
};
