// lkg: persistent last-known-good serving (oz dec 31, 2026).
// run: node --test tests/lkg.test.js
'use strict';
const assert = require('node:assert');
const test = require('node:test');
const { serveSection, CADENCE_MS, _resetForTest, _inflight } =
  require('../api/dashboard/_lkg');

function fakeKv() {
  const store = {};
  return { store, kv: async (op, key, value) => {
    if (op === 'GET') return store[key] ?? null;
    if (op === 'SET') { store[key] = value; return 'OK'; }
    throw new Error(op);
  } };
}
const tick = () => new Promise((r) => setImmediate(r));

test('cold: producer awaited once, stored with timestamp', async () => {
  _resetForTest();
  const { kv, store } = fakeKv();
  let calls = 0;
  const r = await serveSection('travel', async () => { calls++; return { items: [1] }; },
    { now: 1000000, kvDeps: { kv } });
  assert.strictEqual(r.state, 'live');
  assert.deepStrictEqual(r.value, { items: [1] });
  assert.strictEqual(r.fetchedAt, new Date(1000000).toISOString());
  assert.strictEqual(calls, 1);
  assert.ok(store['dashboard:lkg:v1'].includes('travel'));
});

test('warm within cadence: no producer call', async () => {
  _resetForTest();
  const { kv } = fakeKv();
  await serveSection('travel', async () => ({ v: 1 }),
    { now: 1000000, kvDeps: { kv } });
  let calls = 0;
  const r = await serveSection('travel', async () => { calls++; return { v: 2 }; },
    { now: 1000000 + CADENCE_MS.travel - 1, kvDeps: { kv } });
  assert.strictEqual(r.state, 'live');
  assert.deepStrictEqual(r.value, { v: 1 });
  assert.strictEqual(calls, 0);
});

test('stale: serves last-good instantly, background refresh updates', async () => {
  _resetForTest();
  const { kv } = fakeKv();
  await serveSection('travel', async () => ({ v: 1 }),
    { now: 1000000, kvDeps: { kv } });
  let release;
  const slow = () => new Promise((res) => { release = () => res({ v: 2 }); });
  const started = Date.now();
  const r = await serveSection('travel', slow,
    { now: 1000000 + CADENCE_MS.travel + 1, kvDeps: { kv } });
  assert.ok(Date.now() - started < 500, 'page load never blocks on producer');
  assert.strictEqual(r.state, 'stale');
  assert.deepStrictEqual(r.value, { v: 1 });
  assert.strictEqual(r.fetchedAt, new Date(1000000).toISOString());
  release();
  await tick(); await tick();
  const r2 = await serveSection('travel', async () => ({ v: 3 }),
    { now: 1000000 + CADENCE_MS.travel + 2, kvDeps: { kv } });
  assert.deepStrictEqual(r2.value, { v: 2 });
});

test('producer failure keeps last-good labeled; never-fetched is unavailable', async () => {
  _resetForTest();
  const { kv } = fakeKv();
  const down = async () => { throw new Error('upstream down'); };
  const r0 = await serveSection('github', down, { now: 1000, kvDeps: { kv } });
  assert.strictEqual(r0.state, 'unavailable');
  assert.strictEqual(r0.value, null);
  assert.strictEqual(r0.fetchedAt, null);
  await serveSection('github', async () => [{ name: 'a' }],
    { now: 2000, kvDeps: { kv } });
  const r = await serveSection('github', down,
    { now: 2000 + CADENCE_MS.github + 1, kvDeps: { kv }, force: true });
  assert.strictEqual(r.state, 'stale');
  assert.deepStrictEqual(r.value, [{ name: 'a' }]);
  assert.match(r.error, /upstream down/);
});

test('force refresh updates on demand', async () => {
  _resetForTest();
  const { kv } = fakeKv();
  await serveSection('weather', async () => ({ t: 50 }),
    { now: 1000, kvDeps: { kv } });
  const r = await serveSection('weather', async () => ({ t: 61 }),
    { now: 2000, kvDeps: { kv }, force: true });
  assert.strictEqual(r.state, 'live');
  assert.deepStrictEqual(r.value, { t: 61 });
  assert.strictEqual(r.fetchedAt, new Date(2000).toISOString());
});

test('survives process restart: fresh module state reads store', async () => {
  _resetForTest();
  const { kv } = fakeKv();
  await serveSection('digest', async () => ({ edition: { date: '2026-12-31' } }),
    { now: 5000, kvDeps: { kv } });
  _resetForTest(); // eviction/restart: memory gone, store remains
  let calls = 0;
  const r = await serveSection('digest', async () => { calls++; return null; },
    { now: 6000, kvDeps: { kv } });
  assert.strictEqual(r.state, 'live');
  assert.strictEqual(r.value.edition.date, '2026-12-31');
  assert.strictEqual(calls, 0);
  assert.strictEqual(_inflight.size, 0);
});
