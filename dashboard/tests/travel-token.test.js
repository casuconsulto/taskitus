// DASHBOARD_TRAVEL_TOKEN: scoped travel-read bearer (oz 2026-12-28).
const test = require('node:test');
const assert = require('node:assert');
process.env.DASHBOARD_TRAVEL_TOKEN = 'test-travel-token';
const lib = require('../api/dashboard/_lib');
const req = (auth) => ({ headers: auth ? { authorization: auth } : {} });
test('travel token accepts exact bearer', () => {
  assert.equal(lib.authedTravel(req('Bearer test-travel-token')), true);
});
test('travel token rejects wrong/missing/other-scope', () => {
  assert.equal(lib.authedTravel(req('Bearer nope')), false);
  assert.equal(lib.authedTravel(req()), false);
  assert.equal(lib.authedRefresh(req('Bearer test-travel-token')), false);
});
