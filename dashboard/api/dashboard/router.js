// /api/dashboard/router — the single dashboard api entry point.
// consolidated dec 11, 2026 (oz directive): dashboard used to be 6 separate
// functions; vercel's hobby plan caps a project at 12, so the handlers now
// live in this dir as underscore-prefixed modules (vercel does not make
// functions out of _-prefixed files) and this router dispatches to them by
// the ?route= param that vercel.json rewrites add. every public url is
// unchanged, so clients need no changes.
//
// dec 18, 2026 (vercel exit): canonical dashboard is cloudzy caddy ->
// vercel-shim :8090, which loads this router by Host and passes the
// public path through untouched — no ?route= rewrite ever happens there,
// so every route 404'd "unknown dashboard route" (passkey included; the
// shim copy also predated _passkey.js). the router now also derives the
// route from the pathname (/api/dashboard/<route>), serves
// /api/dashboard/health and /api/dashboard/.deploy-token for the driver
// service channel, and loads ../../.env (driver-assembled at
// /srv/vercel-shim/dashboard/.env; the shim unit carries no env at all)
// without overriding anything already in process.env. on vercel none of
// this fires: ?route= wins and no .env ships in the bundle.
//
// the requires below are STATIC on purpose: vercel's bundler only includes
// files it can see in literal require() calls. a dynamic
// require('./_' + name) passes local tests but ships a bundle without the
// handlers (the hub bouncer's first router deploy, dec 9, 2026). do not
// "simplify" this into a dynamic require.
'use strict';

const fs = require('fs');
const path = require('path');

// --- .env (shim hosting only; see header) -------------------------------
// KEY=value lines, first '=' splits, matching surrounding quotes stripped,
// existing process.env wins. values are never logged.
function parseEnv(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    const key = t.slice(0, i).trim();
    let value = t.slice(i + 1).trim();
    if (value.length >= 2
      && ((value[0] === '"' && value.endsWith('"'))
        || (value[0] === "'" && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) out[key] = value;
  }
  return out;
}

try {
  const envPath = path.join(__dirname, '..', '..', '.env');
  for (const [key, value] of Object.entries(
    parseEnv(fs.readFileSync(envPath, 'utf8')))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
} catch (e) { /* no .env: vercel / local tests; env comes from the host */ }

const HANDLERS = {
  'auth': require('./_auth'),
  'data': require('./_data'),
  'dispatch': require('./_dispatch'),
  'dispatch-status': require('./_dispatch-status'),
  'ingest': require('./_ingest'),
  'view-data': require('./_view-data'),
  'producer-feed': require('./_producer-feed'),
  'refresh': require('./_refresh'),
  'travel': require('./_travel'),
};

function sendJson(res, status, obj) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(obj);
}

/**
 * Dispatch one request to the handler named by ?route= (vercel rewrite)
 * or by the /api/dashboard/<route> pathname (cloudzy shim, dec 18 2026).
 * Unknown or missing routes answer 404 json; handlers own their own
 * method/auth checks exactly as they did as standalone functions.
 * req shape is the vercel/shim one: req.query object, req.body already
 * parsed (object or raw string) or a readable stream — _lib.readJson
 * accepts all three. no CORS headers: same-origin only, cookie path
 * /api/dashboard is set by the handlers and unchanged.
 */
module.exports = async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch (e) {
    url = new URL('/', 'http://localhost');
  }
  let route = req.query && typeof req.query.route === 'string'
    ? req.query.route : '';
  if (!route) route = url.searchParams.get('route') || '';
  if (!route) {
    // unified auth: /legacy/auth/callback + /api/dashboard/auth/*
    // land on the auth handler, which reads the sub-route itself
    if (/\/auth\/(callback|login|passkey)/.test(url.pathname)
        || /\/passkey\/?$/.test(url.pathname)) route = 'auth';
    else {
      const m = url.pathname.match(/^\/api\/dashboard\/([^/]+)\/?$/);
      if (m) route = decodeURIComponent(m[1]);
    }
  }

  if (route === 'health') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return sendJson(res, 405, { ok: false, error: 'method not allowed' });
    }
    return sendJson(res, 200, {
      ok: true,
      service: 'dashboard-api',
      kv: Boolean(process.env.KV_REST_API_URL
        && process.env.KV_REST_API_TOKEN),
    });
  }

  if (route === '.deploy-token') {
    // driver service channel writes <remote_dir>/.deploy-token, i.e.
    // ../../.deploy-token from here (/srv/vercel-shim/dashboard/).
    // public proof-of-deployment nonce, grants nothing (driver docs).
    try {
      const tok = fs.readFileSync(
        path.join(__dirname, '..', '..', '.deploy-token'), 'utf8');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(tok);
    } catch (e) {
      return sendJson(res, 404, { ok: false, error: 'no deploy token' });
    }
  }

  const handler = HANDLERS[route];
  if (!handler) {
    return sendJson(res, 404, { ok: false, error: 'unknown dashboard route' });
  }
  return handler(req, res);
};

module.exports._test = { parseEnv, HANDLERS };
