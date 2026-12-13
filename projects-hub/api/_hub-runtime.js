/**
 * Runtime hub renderer — registry data in per request, hub page
 * out (oz dec 13 17:12: "make hub runtime-rendered from
 * registry"). A new/changed registry record appears with no
 * deploy; deploy-time render (render-hub.js) remains only as
 * the last-good snapshot refresher.
 *
 * Failure mode is boring by design (PROGRAMMATIC.md): registry
 * unreachable -> warm in-memory last-good -> bundled snapshot
 * (api/_hub-snapshot.json, refreshed by the manifest build).
 * Never a blank hub. X-Hub-Runtime says which source served:
 * registry | memory | snapshot.
 *
 * ssr-kit contract honored: full html on arrival (no-js reads
 * everything, pager is enhancement), alternate twins linked
 * from the shell, edge swr cache, registry fields escaped by
 * _hub-render. The ssr router (deploy-budget) fetches this
 * function for runtime paths in both modes and owns switch,
 * badge, and x-served-from; this module owns rendering only.
 */
'use strict';
const R = require('./_hub-render');

const REGISTRY_URLS = {
  prod: 'https://api.casuconsulto.click/registry/hub.json',
  preview: 'https://api.casuconsulto.click/registry-preview/hub.json',
};

/** Only the two known instances; anything else is prod. */
function registryUrl(registry) {
  return registry === 'preview' ? REGISTRY_URLS.preview : REGISTRY_URLS.prod;
}

/** Registry bundle -> renderer seed + repos (rows precomputed
 * server-side: card-linked excluded, overrides applied,
 * activity-sorted; feeding them back re-derives the same rows). */
function bundleParts(bundle) {
  const seed = {
    updated: bundle.updated, stats: bundle.stats,
    categories: bundle.categories, projects: bundle.projects,
    now: bundle.now, githubOverrides: bundle.githubOverrides || {},
  };
  const repos = (bundle.githubRows || []).map(r => ({
    name: r.name, description: r.description || '',
    language: r.language || null, url: r.url,
    pushedAt: r.pushedAt || '', visibility: 'PUBLIC',
  }));
  return { seed, repos };
}

/**
 * Fetch the registry bundle with last-good fallback.
 * cache is a plain object keyed by registry name, held by the
 * handler across warm invocations.
 */
async function getBundle({ registry, fetchImpl, snapshot, cache }) {
  const key = registry === 'preview' ? 'preview' : 'prod';
  try {
    const res = await fetchImpl(registryUrl(key), {
      signal: AbortSignal.timeout(4000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('registry ' + res.status);
    const bundle = await res.json();
    if (!bundle || !Array.isArray(bundle.projects) || !bundle.projects.length) {
      throw new Error('registry bundle has no projects');
    }
    if (cache) cache[key] = bundle;
    return { bundle, source: 'registry' };
  } catch (e) {
    if (cache && cache[key]) return { bundle: cache[key], source: 'memory' };
    return { bundle: snapshot, source: 'snapshot' };
  }
}

/** Render html/json/txt from a bundle. Pure given shell+bundle. */
function renderRuntime({ shell, bundle, format }) {
  const { seed, repos } = bundleParts(bundle);
  const rows = R.computeGithubRows(seed, repos);
  if (format === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        updated: seed.updated, projectCount: seed.projects.length,
        stats: seed.stats, categories: seed.categories,
        projects: seed.projects, now: seed.now, githubRows: rows,
      }, null, 2) + '\n',
    };
  }
  if (format === 'txt') {
    const txt = [
      'casuconsulto.click — projects hub',
      'updated ' + seed.updated + ' · ' + seed.projects.length + ' projects',
      '',
    ].concat(seed.projects.map(p => {
      const links = R.cardLinks(p).map(l => '  ' + l.label + ': ' + l.url).join('\n');
      return p.title + ' — ' + p.status + '\n  ' + p.summary + (links ? '\n' + links : '');
    })).concat(['', 'github — everything else public', '']).concat(
      rows.map(r => r.name + ' (' + r.language + ') — ' + r.description + '\n  ' + r.url)
    ).join('\n') + '\n';
    return { contentType: 'text/plain; charset=utf-8', body: txt };
  }
  return {
    contentType: 'text/html; charset=utf-8',
    body: R.renderPage(R.extractTemplate(shell), seed, repos),
  };
}

/**
 * Vercel handler factory. Query: registry=prod|preview,
 * format=html|json|txt. Cache: short s-maxage + swr so edits
 * show within a minute and the registry isn't hammered; the
 * ssr router overrides html to no-store for switch flips.
 */
function createHandler({ readShell, snapshot, fetchImpl, cache }) {
  const doFetch = fetchImpl || fetch;
  const warm = cache || {};
  return async function handler(req, res) {
    try {
      const q = new URL(req.url || '/', 'http://hub.invalid').searchParams;
      const format = ['json', 'txt'].includes(q.get('format')) ? q.get('format') : 'html';
      const { bundle, source } = await getBundle({
        registry: q.get('registry'), fetchImpl: doFetch, snapshot, cache: warm,
      });
      const out = renderRuntime({ shell: readShell(), bundle, format });
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
      res.setHeader('X-Hub-Runtime', source);
      res.status(200).send(out.body);
    } catch (e) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(500).send('hub runtime failed: ' + e.message + '\n');
    }
  };
}

module.exports = { REGISTRY_URLS, registryUrl, bundleParts, getBundle, renderRuntime, createHandler };
