// endpoint.test.mjs — themes.casuconsulto.click router core.
// pins routes, cache headers, version pinning, and that generation
// happens from the real definitions at request time.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { route } from '../api/router.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = 'public, s-maxage=300, stale-while-revalidate=86400';

test('selector.js: generated with catalogue, edge-cached', () => {
  const out = route('/selector.js', ROOT);
  assert.equal(out.status, 200);
  assert.match(out.contentType, /text\/javascript/);
  assert.equal(out.headers['Cache-Control'], CACHE);
  assert.ok(out.body.includes('CasuThemes'));
  assert.ok(out.body.includes('"playa"'));
  assert.ok(!out.body.includes('/*__CATALOGUE__*/'));
});

test('selector.css: component styles, edge-cached', () => {
  const out = route('/selector.css', ROOT);
  assert.equal(out.status, 200);
  assert.match(out.contentType, /text\/css/);
  assert.equal(out.headers['Cache-Control'], CACHE);
  assert.ok(out.body.includes('.casu-selector'));
});

test('catalogue.json: 24 themes, cors open, edge-cached', () => {
  const out = route('/catalogue.json', ROOT);
  assert.equal(out.status, 200);
  assert.equal(out.headers['Access-Control-Allow-Origin'], '*');
  assert.equal(out.headers['Cache-Control'], CACHE);
  const catalogue = JSON.parse(out.body);
  assert.equal(catalogue.themes.length, 24);
  assert.equal(catalogue.version, 1);
});

test('boot-snippet.txt: boot map injected', () => {
  const out = route('/boot-snippet.txt', ROOT);
  assert.equal(out.status, 200);
  assert.ok(out.body.includes('"playa"'));
  assert.ok(!out.body.includes('/*__BOOT_MAP__*/'));
  assert.equal(out.headers['Cache-Control'], CACHE);
});

test('versioned paths pin contract v1, same generation', () => {
  const latest = route('/selector.js', ROOT);
  const pinned = route('/v1/selector.js', ROOT);
  assert.equal(pinned.status, 200);
  assert.equal(pinned.body, latest.body);
  assert.equal(route('/v1/catalogue.json', ROOT).status, 200);
});

test('unknown contract version: 404, not a silent latest', () => {
  const out = route('/v99/selector.js', ROOT);
  assert.equal(out.status, 404);
  assert.equal(JSON.parse(out.body).current, 1);
});

test('unknown route: 404 with the route list', () => {
  const out = route('/nope', ROOT);
  assert.equal(out.status, 404);
  const body = JSON.parse(out.body);
  assert.ok(body.routes.includes('/selector.js'));
  assert.ok(body.routes.includes('/v1/selector.js'));
});

test('healthz: ok, never cached', () => {
  const out = route('/healthz', ROOT);
  assert.equal(out.status, 200);
  assert.equal(out.headers['Cache-Control'], 'no-store');
  assert.equal(JSON.parse(out.body).ok, true);
});

test('material.css + living engine: served, edge-cached', () => {
  const mat = route('/material.css', ROOT);
  assert.equal(mat.status, 200);
  assert.match(mat.contentType, /text\/css/);
  assert.ok(mat.body.includes('living-on'));
  const js = route('/living-background.js', ROOT);
  assert.equal(js.status, 200);
  assert.match(js.contentType, /text\/javascript/);
  assert.ok(js.body.includes('CasuLiving'));
  const css = route('/living-background.css', ROOT);
  assert.equal(css.status, 200);
  assert.ok(css.body.includes('#glyphField'));
  assert.equal(route('/v1/living-background.js', ROOT).status, 200);
});
