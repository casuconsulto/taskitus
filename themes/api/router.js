// api/router.js — themes.casuconsulto.click, one catch-all
// serverless function (the standing consolidation pattern).
//
// serves the shared selector component generated from
// themes/<id>.json at request time: always fresh, edge-cached
// (s-maxage + stale-while-revalidate), versioned paths pin the
// contract major version while the catalogue inside still
// regenerates. definitions are the source of truth; nothing here
// is prebaked in the repo.
//
// routes:
//   GET /selector.js      GET /v1/selector.js
//   GET /selector.css     GET /v1/selector.css
//   GET /catalogue.json   GET /v1/catalogue.json   (cors *)
//   GET /boot-snippet.txt GET /v1/boot-snippet.txt
//   GET /material.css     GET /v1/material.css
//   GET /living-background.js/.css (+ /v1/...)
//   GET /healthz
//   GET /v2/manifest.json                     (cors *)
//   GET /v2/themes/<id>/style.css             (short cache)
//   GET /v2/themes/<id>/style.<hash>.css      (immutable, cors *)
// landing page + og image are static files (index.html,
// og-image.png); vercel.json rewrites only the routes above here.
//
// v2 (SPEC-V2.md slice 1) serves the committed bundles build_v2.py
// generates under v2/: manifest + per-theme css, one theme per
// fetch instead of the whole catalogue. the hashed url is the one
// properties link; its hash is sha256(style.css)[:12] and a wrong
// hash 404s rather than serving different bytes under an immutable
// header. the hashed file does not exist on disk on purpose — on
// vercel the static filesystem wins over rewrites (the
// /material.css precedent, verified live dec 15 2026), so a static
// hashed file would shadow this router and lose the immutable
// header. manifest + unhashed style.css DO exist on disk (the
// generic preview host serves them statically), so vercel.json
// carries matching headers for those two paths to keep the spec
// cache policy whichever layer answers.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildCatalogue, CONTRACT_VERSION }
  from '../selector/catalogue.mjs';
import {
  renderSelectorJs, renderBootSnippet,
} from '../selector/generate.mjs';

const CACHE =
  'public, s-maxage=300, stale-while-revalidate=86400';
// v2 cache policy (SPEC-V2.md): hashed css immutable for a year,
// unhashed alias short — debugging only, properties link hashed.
const IMMUTABLE = 'public, max-age=31536000, immutable';
const SHORT =
  'public, max-age=300, s-maxage=300, stale-while-revalidate=86400';

const V2_ROUTES = [
  '/v2/manifest.json',
  '/v2/themes/<id>/style.css',
  '/v2/themes/<id>/style.<hash>.css',
];

function json404(body) {
  return {
    status: 404,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(body) + '\n',
    headers: { 'Cache-Control': CACHE },
  };
}

/**
 * v2 bundle routes, served from the committed v2/ tree. returns
 * null for non-v2 paths so the v1 routing below stays untouched.
 */
function routeV2(path, root) {
  if (path !== '/v2' && !path.startsWith('/v2/')) return null;

  if (path === '/v2/manifest.json') {
    let body;
    try {
      body = readFileSync(join(root, 'v2', 'manifest.json'), 'utf8');
    } catch (e) {
      return json404({ error: 'manifest not built', routes: V2_ROUTES });
    }
    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body,
      headers: {
        'Cache-Control': CACHE,
        'Access-Control-Allow-Origin': '*',
      },
    };
  }

  const css = path.match(
    /^\/v2\/themes\/([a-z0-9][a-z0-9-]*)\/style(?:\.([0-9a-f]{12}))?\.css$/);
  if (css) {
    const [, id, hash] = css;
    let body;
    try {
      body = readFileSync(
        join(root, 'v2', 'themes', id, 'style.css'), 'utf8');
    } catch (e) {
      return json404({ error: `unknown theme ${id}`, routes: V2_ROUTES });
    }
    if (hash) {
      const actual = createHash('sha256').update(body)
        .digest('hex').slice(0, 12);
      if (hash !== actual) {
        return json404({
          error: `unknown hash for ${id}`,
          current: `/v2/themes/${id}/style.${actual}.css`,
        });
      }
    }
    return {
      status: 200,
      contentType: 'text/css; charset=utf-8',
      body,
      headers: {
        'Cache-Control': hash ? IMMUTABLE : SHORT,
        'Access-Control-Allow-Origin': '*',
      },
    };
  }

  return json404({ error: 'not found', routes: V2_ROUTES });
}

function safeRead(path) {
  // a missing static asset must never take the selector down:
  // material/living routes degrade to empty, catalogue survives.
  try { return readFileSync(path, 'utf8'); } catch (e) { return ''; }
}

function loadAll(root) {
  const definitions = readdirSync(join(root, 'themes'))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(
      readFileSync(join(root, 'themes', f), 'utf8')));
  return {
    catalogue: buildCatalogue(definitions),
    selectorSource: readFileSync(
      join(root, 'selector', 'selector.js'), 'utf8'),
    selectorCss: readFileSync(
      join(root, 'selector', 'selector.css'), 'utf8'),
    bootSource: readFileSync(
      join(root, 'selector', 'boot.js'), 'utf8'),
    materialCss: safeRead(join(root, 'material.css')),
    livingJs: safeRead(join(root, 'living-background.js')),
    livingCss: safeRead(join(root, 'living-background.css')),
  };
}

/**
 * pure routing core, separated from the http plumbing so tests
 * can pin routes/headers without a server.
 * returns {status, contentType, body, headers}.
 */
export function route(pathname, root = process.cwd()) {
  let path = pathname;
  const v2 = routeV2(path, root);
  if (v2) return v2;
  const versioned = path.match(/^\/v(\d+)(\/.*)$/);
  if (versioned) {
    if (Number(versioned[1]) !== CONTRACT_VERSION) {
      return {
        status: 404,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          error: `unknown contract version v${versioned[1]}`,
          current: CONTRACT_VERSION,
        }) + '\n',
        headers: { 'Cache-Control': CACHE },
      };
    }
    path = versioned[2];
  }

  const known = [
    '/selector.js', '/selector.css', '/catalogue.json',
    '/boot-snippet.txt', '/healthz', '/material.css',
    '/living-background.js', '/living-background.css',
  ];
  if (!known.includes(path)) {
    return {
      status: 404,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        error: 'not found',
        routes: known.concat(known.map((r) => '/v1' + r), V2_ROUTES),
      }) + '\n',
      headers: { 'Cache-Control': CACHE },
    };
  }

  if (path === '/healthz') {
    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        ok: true, contract: CONTRACT_VERSION,
      }) + '\n',
      headers: { 'Cache-Control': 'no-store' },
    };
  }

  const { catalogue, selectorSource, selectorCss, bootSource,
    materialCss, livingJs, livingCss } = loadAll(root);

  switch (path) {
    case '/selector.js':
      return {
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: renderSelectorJs(selectorSource, catalogue),
        headers: { 'Cache-Control': CACHE },
      };
    case '/selector.css':
      return {
        status: 200,
        contentType: 'text/css; charset=utf-8',
        body: selectorCss,
        headers: { 'Cache-Control': CACHE },
      };
    case '/catalogue.json':
      return {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(catalogue, null, 2) + '\n',
        headers: {
          'Cache-Control': CACHE,
          'Access-Control-Allow-Origin': '*',
        },
      };
    case '/boot-snippet.txt':
      return {
        status: 200,
        contentType: 'text/plain; charset=utf-8',
        body: '// paste inline in <head> with data-host / ' +
          'data-default-theme /\n// data-themes / data-fonts ' +
          'attributes on the script tag.\n' +
          '// contract: CONTRACT.md in ozmos343/themes.\n' +
          renderBootSnippet(bootSource, catalogue) + '\n',
        headers: { 'Cache-Control': CACHE },
      };
    case '/material.css':
      return {
        status: 200,
        contentType: 'text/css; charset=utf-8',
        body: materialCss,
        headers: { 'Cache-Control': CACHE },
      };
    case '/living-background.js':
      return {
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: livingJs,
        headers: { 'Cache-Control': CACHE },
      };
    case '/living-background.css':
      return {
        status: 200,
        contentType: 'text/css; charset=utf-8',
        body: livingCss,
        headers: { 'Cache-Control': CACHE },
      };
    default:
      throw new Error(`unreachable route ${path}`);
  }
}

export default function handler(req, res) {
  try {
    const { pathname } = new URL(req.url, 'https://themes.local');
    const out = route(pathname);
    res.statusCode = out.status;
    res.setHeader('Content-Type', out.contentType);
    for (const [k, v] of Object.entries(out.headers)) {
      res.setHeader(k, v);
    }
    res.end(req.method === 'HEAD' ? undefined : out.body);
  } catch (e) {
    // generation failure must never take a project's page down:
    // the selector is progressive enhancement, and a 500 here is
    // exactly the "endpoint down" case projects already handle.
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'generation failed' }) + '\n');
  }
}
