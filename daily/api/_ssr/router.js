'use strict';
/**
 * router.js — the catch-all router factory.
 *
 * the pattern (proven on the hub bouncer + docs site): one serverless
 * function per project, vercel.json rewrites public urls onto it, the
 * handlers live in underscore-prefixed modules vercel does not turn
 * into functions. this factory is that dispatch, minus the copy-paste:
 * hand it a route table, get back a (req, res) handler.
 *
 * routing: the request pathname is matched against the table first.
 * when a rewrite sends /cad-pems to /api/router?route=cad-pems, the
 * pathname the function sees is the destination, so the ?route= value
 * is matched second. either way the public url never changes.
 *
 * cache doctrine: prebaking belongs at the cdn edge, not in repos.
 * rendered pages ship s-maxage + stale-while-revalidate so the edge
 * holds the copy and revalidates behind the reader's back.
 */

/**
 * cache-control value for a rendered page.
 *
 * @param {number} [sMaxAge=60] - seconds the edge may serve it fresh.
 * @param {number} [swr=300] - stale-while-revalidate window, seconds.
 * @returns {string}
 */
function cacheHeaders(sMaxAge, swr) {
  const a = sMaxAge === undefined ? 60 : sMaxAge;
  const w = swr === undefined ? 300 : swr;
  return `public, max-age=0, s-maxage=${a}, stale-while-revalidate=${w}`;
}

/**
 * parse a request url into pathname + query object. tolerates the
 * relative urls node/vercel hand us.
 *
 * @param {{url?:string}} req
 * @returns {{pathname:string, query:Object<string,string>}}
 */
function parseUrl(req) {
  try {
    const u = new URL((req && req.url) || '/', 'http://ssr.invalid');
    const query = {};
    u.searchParams.forEach((v, k) => { query[k] = v; });
    return { pathname: u.pathname, query };
  } catch (e) {
    return { pathname: '/', query: {} };
  }
}

/**
 * format negotiation: ?format=json|txt asks for the dumb-client
 * version of a page. anything else (including absent) is html.
 *
 * @param {Object<string,string>} query
 * @returns {'html'|'json'|'txt'}
 */
function negotiateFormat(query) {
  const f = query && query.format;
  if (f === 'json' || f === 'txt') return f;
  return 'html';
}

/**
 * send a response. works against vercel's res (statusCode/setHeader/
 * end) and plain node http alike — same surface, no framework.
 *
 * @param {object} res
 * @param {number} status
 * @param {string} body
 * @param {Object<string,string>} [headers]
 */
function send(res, status, body, headers) {
  res.statusCode = status;
  const h = headers || {};
  Object.keys(h).forEach((k) => res.setHeader(k, h[k]));
  res.end(body);
}

/**
 * send an html page with edge-cache headers.
 *
 * @param {object} res
 * @param {string} html
 * @param {object} [opts] - {status=200, sMaxAge, swr, cache=true}.
 *   cache:false for error pages — a 502 must never get edge-cached
 *   and outlive the outage that caused it.
 */
function sendHtml(res, html, opts) {
  const o = opts || {};
  const headers = { 'content-type': 'text/html; charset=utf-8' };
  headers['cache-control'] = o.cache === false
    ? 'no-store'
    : cacheHeaders(o.sMaxAge, o.swr);
  send(res, o.status || 200, html, headers);
}

/**
 * redirect (307 by default: temporary, method-preserving — right for
 * ?format=json pointing at the canonical data endpoint).
 *
 * @param {object} res
 * @param {string} location
 * @param {number} [status=307]
 */
function redirect(res, location, status) {
  send(res, status || 307, '', { location, 'cache-control': 'no-store' });
}

/**
 * build a (req, res) handler from a route table.
 *
 * route keys are pathnames ('/', '/cad-pems') or route names matched
 * against ?route= ('cad-pems'). a key may contain :param segments
 * ('/day/:date'); captured values land in ctx.params. handlers get
 * ctx = {req, res, pathname, query, params, format} and either write
 * the response themselves (sendHtml etc.) or return
 * {status, body, headers}. a handler that throws gets an honest 500
 * text page — no stack traces to the public, the error goes to the
 * function log.
 *
 * @param {Object<string,Function>} routes
 * @param {object} [opts]
 * @param {string} [opts.notFoundBody] - body for unmatched routes.
 * @returns {Function} async (req, res) handler.
 */
function createRouter(routes, opts) {
  const o = opts || {};
  const table = Object.keys(routes || {}).map((key) => ({
    key,
    handler: routes[key],
    segments: key.split('/').filter(Boolean),
  }));

  function match(pathname) {
    const parts = pathname.split('/').filter(Boolean);
    for (const route of table) {
      if (route.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < parts.length; i += 1) {
        const seg = route.segments[i];
        if (seg.charAt(0) === ':') params[seg.slice(1)] = decodeURIComponent(parts[i]);
        else if (seg !== parts[i]) { ok = false; break; }
      }
      if (ok) return { handler: route.handler, params };
    }
    return null;
  }

  return async function router(req, res) {
    const { pathname, query } = parseUrl(req);
    let found = match(pathname);
    if (!found && query.route) {
      // rewrite destination: /api/router?route=cad-pems
      found = match('/' + query.route) || null;
      if (!found && routes[query.route]) {
        found = { handler: routes[query.route], params: {} };
      }
    }
    if (!found) {
      send(res, 404, o.notFoundBody || 'not found\n', {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
      });
      return;
    }
    const ctx = {
      req,
      res,
      pathname,
      query,
      params: found.params,
      format: negotiateFormat(query),
    };
    try {
      const out = await found.handler(ctx);
      if (out && typeof out === 'object' && !res.writableEnded) {
        send(res, out.status || 200, out.body || '', out.headers || {});
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('ssr route failed:', pathname, err);
      if (!res.writableEnded) {
        send(res, 500, 'something broke rendering this page. the data endpoints still work.\n', {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        });
      }
    }
  };
}

module.exports = {
  createRouter,
  cacheHeaders,
  parseUrl,
  negotiateFormat,
  send,
  sendHtml,
  redirect,
};
