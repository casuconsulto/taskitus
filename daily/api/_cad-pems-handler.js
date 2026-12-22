'use strict';
/**
 * _cad-pems-handler.js — fetch + render glue for the cads/pems page.
 *
 * shared verbatim between daily (api/router.js) and the hub
 * (api/cad-pems/router.js); only the `site` config differs. the
 * renderer is pure, this file owns the network and the status codes:
 *
 * - ?format=json|txt  -> 307 to the canonical api endpoint. the api
 *   is the dumb-client surface; this page just points at it.
 * - api fetch fails   -> 502 with a readable page + endpoint links,
 *   cache-control no-store. never fake entries, never a blank 500.
 * - lifelog fails     -> 200, entries rendered, lifelog absence
 *   stated on the page. the check-ins are the load-bearing half.
 * - discourse fails   -> 200, entries rendered, no fragment and no
 *   placeholder (discourse-api SPEC 3.8 fail-open).
 * - both fine         -> 200, edge-cached (s-maxage + swr): the
 *   prebake lives at the cdn, where oz said it belongs.
 *
 * env: CADS_API_BASE overrides the api base (local testing against a
 * fixture server); LIFELOG_URL overrides the lifelog json url;
 * DISCOURSE_API_BASE / DISCOURSE_TIMEOUT_MS shape the discourse
 * embed (see _discourse-embed.js).
 */
const { fetchJson } = require('./_ssr/fetch');
const { sendHtml, redirect } = require('./_ssr/router');
const { renderCadPemsPage } = require('./_render-cad-pems');
const { fetchDiscourseFragments, DEFAULT_DISCOURSE_BASE } = require('./_discourse-embed');

const DEFAULT_API_BASE = 'https://api.casuconsulto.click/cads';
// dec 18 2026 (sweep #6): lifelog single source is cads-api
// sqlite; daily/lifelog.json is only a labeled fallback snapshot.
const DEFAULT_LIFELOG_URL = 'https://api.casuconsulto.click/cads/lifelog.json';

/**
 * build the route handler.
 *
 * @param {object} opts
 * @param {object} opts.site - passed through to the renderer
 *   ({url, siteName, ogImage, cssHref, touchIcon, heading, kicker}).
 * @param {Function} [opts.fetchImpl] - injectable for tests.
 * @param {object} [opts.env] - defaults to process.env.
 * @returns {Function} async (ctx) handler for ssr-kit createRouter.
 */
function makeCadPemsHandler(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const apiBase = String(env.CADS_API_BASE || DEFAULT_API_BASE).replace(/\/$/, '');
  const lifelogUrl = env.LIFELOG_URL || DEFAULT_LIFELOG_URL;
  const discourseBase = String(env.DISCOURSE_API_BASE || DEFAULT_DISCOURSE_BASE).replace(/\/$/, '');
  const discourseTimeoutMs = Number(env.DISCOURSE_TIMEOUT_MS) || undefined;

  return async function cadPemsHandler(ctx) {
    if (ctx.format === 'json') return redirect(ctx.res, `${apiBase}/entries.json`);
    if (ctx.format === 'txt') return redirect(ctx.res, `${apiBase}/entries.txt`);

    let entries;
    try {
      const data = await fetchJson(`${apiBase}/entries.json`, { fetchImpl: o.fetchImpl });
      entries = Array.isArray(data) ? data : (data && data.entries) || [];
    } catch (err) {
      const html = renderCadPemsPage({
        apiBase,
        lifelogUrl,
        site: o.site,
        error: `fetching ${apiBase}/entries.json failed (${err.reason || err.message}).`,
      });
      return sendHtml(ctx.res, html, { status: 502, cache: false });
    }

    let lifelog = [];
    let lifelogError = null;
    const lifelogPromise = (async () => {
      try {
        const data = await fetchJson(lifelogUrl, { fetchImpl: o.fetchImpl });
        lifelog = Array.isArray(data) ? data : (data && data.entries) || [];
      } catch (err) {
        lifelogError = err.reason || err.message;
      }
    })();
    // discourse embed runs beside the lifelog fetch; it never
    // rejects and never delays the page past its own bound.
    const discoursePromise = fetchDiscourseFragments({
      discourseBase,
      entryIds: entries.map((e) => e && e.id).filter((id) => id != null),
      fetchImpl: o.fetchImpl,
      timeoutMs: discourseTimeoutMs,
    }).catch(() => ({}));
    const [, discourseByEntryId] = await Promise.all([lifelogPromise, discoursePromise]);

    const html = renderCadPemsPage({
      entries,
      lifelog,
      lifelogError,
      apiBase,
      lifelogUrl,
      discourseBase,
      discourseByEntryId,
      site: o.site,
    });
    return sendHtml(ctx.res, html, { sMaxAge: 60, swr: 300 });
  };
}

module.exports = { makeCadPemsHandler, DEFAULT_API_BASE, DEFAULT_LIFELOG_URL };
