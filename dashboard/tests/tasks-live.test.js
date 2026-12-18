// live task groups (dec 11, 2026): shaping parity with fetch_tasks.py
// emit(), projects roll-up from live groups, merge + stale fallback.
// run: node --test tests/tasks-live.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const live = require(path.join(__dirname, '..', 'api/dashboard/_tasks-live.js'));

const TASKS = [
  { id: 'a', area: 'music', state: 'active', headline: 'A', summary: 'Low priority — do a', status: 'needs_you', priority: 'low', source_date: 'Dec 1', details: 'da', request: 'ra' },
  { id: 'b', area: 'music', state: 'done', headline: 'B', summary: 'done thing', status: 'working', priority: 'none' },
  { id: 'c', area: 'health', state: 'active', headline: 'C', summary: 'High priority — watch c', status: 'watching', priority: 'high', dispatch_state: 'working', dispatch_job_id: 'bp-1', dispatch_report: 'r', dispatch_updated_at: 't', source: { label: 'x', url: 'https://x' } },
  { id: 'd', area: 'messages', state: 'hibernating', headline: 'D', summary: 'zzz', status: 'waiting', priority: 'none' },
  { id: 'e', area: 'systems', state: 'active', headline: 'E', summary: 'plain', status: 'waiting', priority: 'none' },
];

test('shapeGroups mirrors fetch_tasks.py emit()', () => {
  const groups = live.shapeGroups(TASKS);
  assert.deepStrictEqual(groups.map((g) => g.area),
    ['Health', 'Recovery', 'Music', 'Money', 'Systems', 'Making', 'Messages']);
  const music = groups.find((g) => g.area === 'Music');
  assert.strictEqual(music.items.length, 1); // done excluded
  assert.deepStrictEqual(music.items[0], {
    date: 'Dec 1', details: 'da', headline: 'A', id: 'a', request: 'ra',
    status: 'needs_you', summary: 'do a', priority: 'low',
    dispatch_state: null, dispatch_job_id: null, dispatch_report: '',
    dispatch_updated_at: null,
  });
  const health = groups.find((g) => g.area === 'Health');
  assert.strictEqual(health.items[0].summary, 'watch c'); // prefix stripped
  assert.strictEqual(health.items[0].dispatch_state, 'working');
  assert.deepStrictEqual(health.items[0].source, { label: 'x', url: 'https://x' });
  assert.strictEqual(groups.find((g) => g.area === 'Messages').items.length, 0);
});

test('projectsFromGroups excludes health/messages, carries stall, stalled first', () => {
  const groups = live.shapeGroups(TASKS);
  const projects = live.projectsFromGroups(groups, [{ id: 'e', stall: 'blocked on x' }]);
  assert.deepStrictEqual(projects.map((p) => p.id), ['e', 'a']); // stall first
  assert.strictEqual(projects[0].stall, 'blocked on x');
  assert.strictEqual(projects[0].where, 'plain');
  assert.strictEqual(projects[1].title, 'A');
});

test('withLiveTasks merges live groups over snapshot', async () => {
  const snapshot = { groups: [{ area: 'Music', items: [] }], projects: [], updatedAt: 'old' };
  const fetchImpl = async (url, opts) => {
    assert.strictEqual(opts.headers.Authorization, 'Bearer test-token');
    return { ok: true, json: async () => ({ tasks: TASKS }) };
  };
  const { data, live: isLive } = await live.withLiveTasks(snapshot, { token: 'test-token', fetchImpl });
  assert.strictEqual(isLive, true);
  assert.strictEqual(data.tasksLive.live, true);
  assert.ok(data.tasksLive.fetchedAt);
  assert.strictEqual(data.updatedAt, 'old'); // non-task sections stay snapshot
  assert.strictEqual(data.groups.find((g) => g.area === 'Music').items.length, 1);
  assert.ok(!JSON.stringify(data).includes('test-token'));
});

test('withLiveTasks falls back to snapshot, marked stale, never silent', async () => {
  const snapshot = { groups: [{ area: 'Music', items: [{ id: 'old' }] }], projects: [] };
  const fetchImpl = async () => { throw new Error('boom'); };
  const { data, live: isLive } = await live.withLiveTasks(snapshot, { token: 't', fetchImpl });
  assert.strictEqual(isLive, false);
  assert.deepStrictEqual(data.groups, snapshot.groups);
  assert.strictEqual(data.tasksLive.live, false);
  assert.strictEqual(data.tasksLive.stale, true);
  assert.strictEqual(data.tasksLive.reason, 'tasks api unreachable');
});

test('missing read token is a stale fallback, not a crash', async () => {
  const { data, live: isLive } = await live.withLiveTasks({ groups: [] }, { token: '' });
  assert.strictEqual(isLive, false);
  assert.strictEqual(data.tasksLive.reason, 'read token not configured');
});

test('upstream non-200 and bad payload fall back stale', async () => {
  const bad1 = async () => ({ ok: false, status: 401, json: async () => ({}) });
  const bad2 = async () => ({ ok: true, json: async () => ({ nope: 1 }) });
  for (const fetchImpl of [bad1, bad2]) {
    const { live: isLive } = await live.withLiveTasks({ groups: [] }, { token: 't', fetchImpl });
    assert.strictEqual(isLive, false);
  }
});

test('baked counts scrubbed from stored task text (dec 18, 2026)', () => {
  const groups = live.shapeGroups([
    { id: 'sober-glance', area: 'health', state: 'active', headline: 'counts',
      summary: 'One place for both counts — 92 days sober, nicotine-free day 42.',
      details: '87 days sober since Sep 14, 2026', status: 'watching' },
    { id: 'quit', area: 'health', state: 'active', headline: 'quit',
      summary: 'Day 42 nicotine-free.', status: 'watching' },
  ]);
  const blob = JSON.stringify(groups);
  assert.ok(!/\d+ days sober|nicotine-free day \d+|Day \d+ nicotine/.test(blob));
  assert.ok(blob.includes('sober since Sep 14, 2026'));
});
