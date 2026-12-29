// producer-feed gates (dec 29, 2026 grammar flip): bearer token required,
// scope validated, method gated. payload shaping is the /data + /view-data
// shaping reused verbatim; live parity is verified against the canonical
// instance before the caddy flip, not here. run: node --test tests/producer-feed.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const handler = require(path.join(__dirname, '..', 'api/dashboard/_producer-feed.js'));
const router = require(path.join(__dirname, '..', 'api/dashboard/router.js'));

function mockRes() {
  return {
    headers: {}, body: '', statusCode: 0,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    json(o) { this.body = JSON.stringify(o); return this; },
  };
}

test('unconfigured token -> 503, wrong token -> 401, bad scope -> 400, POST -> 405', async () => {
  delete process.env.DASHBOARD_PRODUCER_TOKEN;
  let res = mockRes();
  await handler({ method: 'GET', query: {}, headers: {} }, res);
  assert.strictEqual(res.statusCode, 503);

  process.env.DASHBOARD_PRODUCER_TOKEN = 'test-producer-token';
  res = mockRes();
  await handler({ method: 'GET', query: {}, headers: { authorization: 'Bearer nope' } }, res);
  assert.strictEqual(res.statusCode, 401);

  res = mockRes();
  await handler({ method: 'GET', query: { scope: 'everything' },
    headers: { authorization: 'Bearer test-producer-token' } }, res);
  assert.strictEqual(res.statusCode, 400);

  res = mockRes();
  await handler({ method: 'POST', query: {},
    headers: { authorization: 'Bearer test-producer-token' } }, res);
  assert.strictEqual(res.statusCode, 405);
  delete process.env.DASHBOARD_PRODUCER_TOKEN;
});

test('router dispatches producer-feed by pathname', async () => {
  delete process.env.DASHBOARD_PRODUCER_TOKEN;
  const res = mockRes();
  await router({ method: 'GET', url: '/api/dashboard/producer-feed?scope=public',
    query: { scope: 'public' }, headers: {} }, res);
  assert.strictEqual(res.statusCode, 503); // reached handler, not 404
});
