// POST /api/dashboard/refresh?section=<name|all> — refresh on
// demand (oz dec 31, 2026). authed legacy session; runs the
// section producers awaited, updates persistent last-known-good,
// returns per-section freshness. current data is never blanked:
// a failed producer keeps last-good, labeled stale in the reply.
'use strict';

const lib = require('./_lib');
const oidc = require('./_oidc');
const { loadBaseData } = require('./_base');
const { withLiveSections } = require('./_sections-live');

const SECTIONS = ['weather', 'github', 'digest', 'agenda', 'travel', 'affect'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return lib.sendError(res, 405, 'method not allowed');
  }
  if (!await oidc.requireScope(req, res, 'dashboard:legacy:read')) return;
  const section = (req.query && req.query.section) || 'all';
  if (section !== 'all' && !SECTIONS.includes(section)) {
    return lib.sendError(res, 400, `section must be all or one of ${SECTIONS.join(', ')}`);
  }
  const base = await loadBaseData(lib);
  const sections = await withLiveSections(base.data,
    { forceRefresh: section });
  return lib.sendJson(res, 200, { ok: true, section,
    freshness: sections.data.sectionsLive.freshness });
};
