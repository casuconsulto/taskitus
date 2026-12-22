// router consolidation checks (dec 11, 2026): one function, every public
// url rewritten to it, dispatch reaches the real handler, unknown routes
// 404. run: node --test tests/router.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const API_DIR = path.join(ROOT, 'api/dashboard');
const ROUTES = [['auth', '/api/dashboard/auth'], ['passkey', '/api/dashboard/passkey'], ['data', '/api/dashboard/data'], ['dispatch', '/api/dashboard/dispatch'], ['dispatch-status', '/api/dashboard/dispatch-status'], ['ingest', '/api/dashboard/ingest'], ['view-data', '/api/dashboard/view-data']]; // [route, public url]
const router = require(path.join(API_DIR, 'router.js'));

function mockRes() {
  return {
    headers: {}, body: '', statusCode: 0,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    json(o) { this.body = JSON.stringify(o); return this; },
  };
}

test('only router.js is a function (handlers are _-prefixed)', () => {
  const fns = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (e.name.endsWith('.js') && !e.name.startsWith('_'))
        fns.push(path.relative(API_DIR, path.join(dir, e.name)));
    }
  })(API_DIR);
  assert.deepStrictEqual(fns, ['router.js']);
});

test('vercel.json rewrites every public url to the router', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const bySource = Object.fromEntries(
    (cfg.rewrites || []).map((r) => [r.source, r.destination]));
  for (const [route, url] of ROUTES)
    assert.strictEqual(bySource[url],
      '/api/dashboard/router' + '?route=' + route, url);
});

test('unknown route 404s', async () => {
  const res = mockRes();
  await router({ method: 'GET', url: '/x?route=nope',
    query: { route: 'nope' }, headers: {} }, res);
  assert.strictEqual(res.statusCode, 404);
});

test('known route reaches its handler (auth -> 405)', async () => {
  const res = mockRes();
  await router({ method: 'GET',
    url: '/x?route=auth&seed=42&slug=test',
    query: { route: 'auth', seed: '42', slug: 'test' },
    headers: { host: 'example.test' } }, res);
  assert.strictEqual(res.statusCode, 405);
});

// dec 18, 2026 (vercel exit / cloudzy shim): the shim passes the public
// pathname through with no ?route= — dispatch must derive the route from
// /api/dashboard/<route>, with the shim req shape (query {}, body already
// parsed). synthetic env only; no kv (login-options degrades to empty
// allowCredentials, passcode auth needs only the hash).
const crypto = require('node:crypto');

async function shimCall(method, url, body, headers = {}) {
  const res = mockRes();
  await router({
    method, url, query: {}, body,
    headers: { host: 'dashboard.casuconsulto.click', ...headers },
  }, res);
  return { res, json: JSON.parse(res.body || '{}') };
}

test('shim pathname dispatch: auth 405 / wrong passcode 401 / right 200 + cookie path', async () => {
  process.env.DASHBOARD_UI_PASSCODE_HASH =
    crypto.createHash('sha256').update('test-pass').digest('hex');
  process.env.DASHBOARD_UI_SECRET = 'router-test-secret';
  assert.strictEqual((await shimCall('GET', '/api/dashboard/auth')).res.statusCode, 405);
  assert.strictEqual(
    (await shimCall('POST', '/api/dashboard/auth', { passcode: 'no' })).res.statusCode, 401);
  const ok = await shimCall('POST', '/api/dashboard/auth', { passcode: 'test-pass' });
  assert.strictEqual(ok.res.statusCode, 200, ok.res.body);
  assert.match(ok.res.headers['Set-Cookie'], /^dashboard_session=/);
  assert.ok(ok.res.headers['Set-Cookie'].includes('Path=/api/dashboard'),
    'cookie path preserved');
  assert.ok(!('Access-Control-Allow-Origin' in ok.res.headers),
    'same-origin only, no CORS widening');
});

test('shim pathname dispatch: passkey login-options reaches _passkey', async () => {
  process.env.DASHBOARD_UI_SECRET = 'router-test-secret';
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;
  const r = await shimCall('POST', '/api/dashboard/passkey',
    { action: 'login-options' });
  assert.strictEqual(r.res.statusCode, 200, r.res.body);
  assert.strictEqual(r.json.options.rpId, 'dashboard.casuconsulto.click'); // per-host rp (oz 2026-12-22)
  assert.ok(r.json.token && r.json.options.challenge);
  // enrollment still session-gated through the pathname route
  const gated = await shimCall('POST', '/api/dashboard/passkey',
    { action: 'register-options' });
  assert.strictEqual(gated.res.statusCode, 401);
});

test('shim pathname dispatch: data/view-data/dispatch-status auth gates + unknown 404', async () => {
  assert.strictEqual((await shimCall('GET', '/api/dashboard/data')).res.statusCode, 401);
  assert.strictEqual(
    (await shimCall('GET', '/api/dashboard/dispatch-status?task_id=x')).res.statusCode, 401);
  assert.strictEqual((await shimCall('GET', '/api/dashboard/nope')).res.statusCode, 404);
  assert.strictEqual((await shimCall('GET', '/api/other/auth')).res.statusCode, 404);
});

test('health + deploy-token routes for the driver service channel', async () => {
  const h = await shimCall('GET', '/api/dashboard/health');
  assert.strictEqual(h.res.statusCode, 200);
  assert.strictEqual(h.json.service, 'dashboard-api');
  const t = await shimCall('GET', '/api/dashboard/.deploy-token');
  // no token file in the repo checkout; on the shim the driver writes it
  assert.strictEqual(t.res.statusCode, 404);
});

test('parseEnv: first = splits, quotes stripped, comments skipped', () => {
  const { parseEnv } = router._test;
  assert.deepStrictEqual(
    parseEnv('# c\nA=1\nB="x=y"\nC=\'z\'\nBAD LINE\nD={"a":1}\n'),
    { A: '1', B: 'x=y', C: 'z', D: '{"a":1}' });
});
