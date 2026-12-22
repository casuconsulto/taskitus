'use strict';
/**
 * _discourse-embed.js — ssr embed of discourse fragments into the
 * daily cad-pems page (discourse-api SPEC 3.8/3.15, slice 3,
 * oz "go" dec 21 2026).
 *
 * shape: one discovery read (GET <base>/property/cads.json — public
 * discourses only, so private ones are indistinguishable from
 * missing ones), filtered to entries actually on the page, then the
 * spec's embedding lookup per subject
 * (GET <base>/by-subject?property=cads&subject_type=entry&subject_id=<id>),
 * then the server-rendered fragment.html for each resolved discourse.
 * cost is 1 + 2n requests where n is discourses on the page, not
 * entries on the page — generalizing per-entry stays cheap as
 * check-ins accumulate.
 *
 * fail-open is the whole contract: down, slow, private, malformed,
 * or junk fragment all resolve to "no fragment for that entry" and
 * the page renders exactly as it did before discourse existed. no
 * placeholder, no error box, no existence leak. a summary layer
 * must never take the property down with it (SPEC 3.8).
 *
 * env: DISCOURSE_API_BASE overrides the base (tests, dead-base
 * fail-open proof); DISCOURSE_TIMEOUT_MS bounds the whole embed
 * (default 2500ms across all phases, not per request).
 */

const DEFAULT_DISCOURSE_BASE = 'https://api.casuconsulto.click/discourse';
const DEFAULT_TIMEOUT_MS = 2500;

/**
 * fetch with the remaining slice of a shared deadline.
 * @returns {Promise<object>} response-like {ok,status,json,text}
 */
async function fetchWithin(fetchImpl, url, deadline, accept) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error('discourse embed deadline exceeded');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remaining);
  try {
    // race as well as abort: an injected fetch that ignores the
    // signal must still not hang the page.
    return await Promise.race([
      fetchImpl(url, { signal: controller.signal, headers: { accept } }),
      new Promise((_, reject) => {
        controller.signal.addEventListener('abort',
          () => reject(new Error('discourse embed timed out')), { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithin(fetchImpl, url, deadline) {
  const res = await fetchWithin(fetchImpl, url, deadline, 'application/json');
  if (!res || !res.ok) throw new Error(`discourse answered ${res ? res.status : 'nothing'}`);
  return res.json();
}

/**
 * rewrite fragment-relative urls onto the discourse origin. the
 * fragment links its json/txt/turns twins and posts commentary to
 * paths relative to the api host (/discourse/...); embedded on
 * daily those would 404 against the wrong origin.
 */
function absolutizeFragment(html, discourseBase) {
  const origin = new URL(discourseBase).origin;
  return html.replace(/(href|action)="(\/[^"]*)"/g,
    (m, attr, path) => `${attr}="${origin}${path}"`);
}

/**
 * resolve fragments for the entries on the page.
 *
 * @param {object} opts
 * @param {string} opts.discourseBase - e.g. https://api.casuconsulto.click/discourse
 * @param {Array<string|number>} opts.entryIds - ids rendered on the page.
 * @param {Function} [opts.fetchImpl] - injectable for tests.
 * @param {number} [opts.timeoutMs] - whole-embed bound.
 * @returns {Promise<Object<string,string>>} entry id -> fragment html.
 *   empty object on any failure; never rejects.
 */
async function fetchDiscourseFragments(opts) {
  const o = opts || {};
  const base = String(o.discourseBase || DEFAULT_DISCOURSE_BASE).replace(/\/$/, '');
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  const wanted = new Set((o.entryIds || []).map(String));
  if (!wanted.size || typeof fetchImpl !== 'function') return {};
  const deadline = Date.now() + (o.timeoutMs || DEFAULT_TIMEOUT_MS);

  let subjectIds;
  try {
    const index = await fetchJsonWithin(fetchImpl, `${base}/property/cads.json`, deadline);
    const discourses = (index && index.discourses) || [];
    subjectIds = [...new Set(discourses
      .filter((d) => d && d.subject
        && d.subject.property === 'cads'
        && d.subject.subject_type === 'entry'
        && wanted.has(String(d.subject.subject_id)))
      .map((d) => String(d.subject.subject_id)))];
  } catch (err) {
    return {}; // discovery down/slow: page renders without discourse
  }

  const out = {};
  await Promise.all(subjectIds.map(async (subjectId) => {
    try {
      const resolved = await fetchJsonWithin(fetchImpl,
        `${base}/by-subject?property=cads&subject_type=entry&subject_id=${encodeURIComponent(subjectId)}`,
        deadline);
      const record = resolved && resolved.discourses && resolved.discourses[0];
      if (!record || !record.fragment_url) return;
      const fragmentUrl = new URL(record.fragment_url, `${base}/`).toString();
      const res = await fetchWithin(fetchImpl, fragmentUrl, deadline, 'text/html');
      if (!res || !res.ok) return;
      const html = await res.text();
      // only embed what is recognizably a discourse fragment;
      // anything else is omitted, never injected on trust.
      if (typeof html !== 'string' || !html.includes('class="discourse"')) return;
      out[subjectId] = absolutizeFragment(html, base);
    } catch (err) {
      // per-subject fail-open: one bad discourse omits only itself
    }
  }));
  return out;
}

module.exports = {
  fetchDiscourseFragments, absolutizeFragment,
  DEFAULT_DISCOURSE_BASE, DEFAULT_TIMEOUT_MS,
};
