// api/search.js — journal-reader full-text search (serverless, zero deps).
//
// GET /api/search?q=<query>
// Tokenizes the query the same way populate-search.js tokenizes bodies
// (lowercase, split on non-alphanumeric, drop empty tokens) and ANDs the
// terms: an entry must contain ALL query terms. Excerpts come from the
// inverted index (journal:search:<term> -> [{slug, title, excerpt}]).
//
// env: KV_REST_API_URL / KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_*),
// shared with the projects-hub hardchats-kv store (key prefix
// journal:search:). 503 when not configured. 400 on an empty query.
'use strict';
const { kvPipeline, kvConfigured, sendJson, sendError, queryOf } = require('./_lib');

const PREFIX = 'journal:search:';

function tokenize(s) {
  return String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return sendError(res, 405, 'method not allowed');
  const q = queryOf(req);
  const terms = [...new Set(tokenize(q.q || ''))];
  if (!terms.length) return sendError(res, 400, 'empty query');
  if (!kvConfigured()) return sendError(res, 503, 'search unavailable');
  let lists;
  try {
    lists = await kvPipeline(terms.map((t) => ['GET', PREFIX + t]));
  } catch (err) {
    return sendError(res, err.status || 502, err.message);
  }
  // AND: keep entries present under every term. The excerpt returned is
  // the first term's hit excerpt (the index stores one excerpt per term
  // per entry, around that term's first occurrence).
  const bySlug = new Map();
  lists.forEach((raw) => {
    let hits = [];
    try { hits = raw ? JSON.parse(raw) : []; } catch { hits = []; }
    for (const h of hits) {
      const cur = bySlug.get(h.slug);
      if (!cur) bySlug.set(h.slug, { count: 1, title: h.title, excerpt: h.excerpt });
      else cur.count++;
    }
  });
  const results = [...bySlug.entries()]
    .filter(([, v]) => v.count === terms.length)
    .map(([slug, v]) => ({ slug, title: v.title, excerpt: v.excerpt }));
  return sendJson(res, 200, { results });
};
