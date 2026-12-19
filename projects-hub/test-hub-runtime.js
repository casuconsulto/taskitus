#!/usr/bin/env node
/**
 * Runtime hub renderer tests (oz dec 13 17:12: hub renders at
 * request time from the registry; a record change appears with
 * no redeploy; registry down serves last-good, never blank).
 * Run: node test-hub-runtime.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const RT = require('./api/_hub-runtime');
const R = require('./api/_hub-render');

const here = __dirname;
const seed = JSON.parse(fs.readFileSync(path.join(here, 'registry-seed.json'), 'utf8'));
const shell = fs.readFileSync(path.join(here, 'index.html'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else { failed++; console.error('FAIL: ' + name + (detail ? ' — ' + detail : '')); }
}

function bundleWith(title) {
  const projects = JSON.parse(JSON.stringify(seed.projects));
  projects[1].title = title;
  return {
    updated: 'Dec 13, 2026', stats: seed.stats, categories: seed.categories,
    projects, now: seed.now, githubOverrides: seed.githubOverrides || {},
    githubRows: [
      { name: 'newer-repo', description: 'new', language: 'go', url: 'https://github.com/ozmos343/newer-repo', pushedAt: '2026-12-13T20:00:00Z' },
      { name: 'older-repo', description: 'old', language: 'rust', url: 'https://github.com/ozmos343/older-repo', pushedAt: '2026-12-01T20:00:00Z' },
    ],
  };
}
const okFetch = bundle => async () => ({ ok: true, status: 200, json: async () => bundle });
const deadFetch = async () => { throw new Error('registry down'); };

(async function () {
  // record change visible at request time, no redeploy
  const live = await RT.getBundle({ registry: 'preview', fetchImpl: okFetch(bundleWith('runtime-marker-xyz')), snapshot: bundleWith('snapshot-title'), cache: {} });
  check('source is registry', live.source === 'registry', live.source);
  const page = RT.renderRuntime({ shell, bundle: live.bundle, format: 'html' });
  check('changed record renders', page.body.includes('runtime-marker-xyz'));
  // merged total: seed + layout extraCards (sigsegv, REARCHITECTURE.md)
  const T = R.mergeLayout(seed).ordered.length;
  check('count computed', page.body.includes(T + ' projects — featured five up top'));
  check('meta count computed', page.body.includes('— ' + T + ' projects and works in progress'));
  check('github rows activity order', page.body.indexOf('newer-repo') < page.body.indexOf('older-repo'));
  check('no-js full page: cards + rows in html', page.body.includes('data-github-row') && page.body.includes('data-card'));
  check('html content type', /text\/html/.test(page.contentType));

  // fallback: registry down -> bundled snapshot, never blank
  const fb = await RT.getBundle({ registry: 'prod', fetchImpl: deadFetch, snapshot: bundleWith('snapshot-title'), cache: {} });
  check('fallback source snapshot', fb.source === 'snapshot', fb.source);
  check('fallback renders snapshot', RT.renderRuntime({ shell, bundle: fb.bundle }).body.includes('snapshot-title'));

  // warm memory last-good beats bundled snapshot
  const cache = {};
  await RT.getBundle({ registry: 'prod', fetchImpl: okFetch(bundleWith('warm-title')), snapshot: bundleWith('snapshot-title'), cache });
  const warm = await RT.getBundle({ registry: 'prod', fetchImpl: deadFetch, snapshot: bundleWith('snapshot-title'), cache });
  check('warm memory source', warm.source === 'memory', warm.source);
  check('warm memory renders', RT.renderRuntime({ shell, bundle: warm.bundle }).body.includes('warm-title'));

  // twins
  const json = RT.renderRuntime({ shell, bundle: live.bundle, format: 'json' });
  const parsed = JSON.parse(json.body);
  check('json twin count', parsed.projectCount === seed.projects.length);
  check('json twin rows', parsed.githubRows.length === 2 && parsed.githubRows[0].name === 'newer-repo');
  const txt = RT.renderRuntime({ shell, bundle: live.bundle, format: 'txt' });
  check('txt twin marker', txt.body.includes('runtime-marker-xyz'));

  // registry url selection: preview explicit, prod default, junk -> prod
  check('preview url', RT.registryUrl('preview').includes('/registry-preview/'));
  check('prod url', RT.registryUrl('prod').includes('/registry/hub.json'));
  check('junk registry falls to prod', RT.registryUrl('evil').includes('/registry/hub.json'));

  // handler: headers + status
  const handler = RT.createHandler({
    readShell: () => shell, snapshot: bundleWith('snapshot-title'),
    fetchImpl: okFetch(bundleWith('handler-marker')), cache: {},
  });
  const res = { headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.code = c; return this; }, send(b) { this.body = b; } };
  await handler({ url: '/api/hub-runtime?registry=preview' }, res);
  check('handler 200', res.code === 200, String(res.code));
  check('handler runtime header', res.headers['x-hub-runtime'] === 'registry', res.headers['x-hub-runtime']);
  check('handler swr cache', /stale-while-revalidate/.test(res.headers['cache-control'] || ''));
  check('handler body marker', (res.body || '').includes('handler-marker'));

  console.log('hub-runtime: ' + passed + '/' + (passed + failed) + ' passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
