// dispatch auth seam (dec 16, 2026): oz signed into the dashboard,
// then dispatch asked for a second passcode — the shell still called
// tasks auth directly (tasks/bidipoqo passcode + localStorage token)
// instead of the same-origin proxy that checks the dashboard session
// cookie and bridges server-side (built dec 10, shell never migrated).
// pins builder + both shells: proxy only, no second sign-in.
// run: node --test tests/dispatch-proxy.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('builder rewrites dispatch onto the session proxy', () => {
  const src = read('build-shell.py');
  assert.ok(src.includes('dispatch auth seam'));
  assert.ok(src.includes("/api/dashboard/dispatch'"));
  assert.ok(src.includes('dispatch-status?task_id='));
});

for (const f of ['index.html', 'view.html']) {
  test(f + ': dispatch via dashboard session, no second passcode', () => {
    const html = read(f);
    assert.ok(html.includes(
      "fetch('/api/dashboard/dispatch',{method:'POST',credentials:'same-origin'"));
    assert.ok(html.includes(
      "fetch('/api/dashboard/dispatch-status?task_id='"));
    assert.ok(html.includes('body:JSON.stringify({task_id:it.id,instruction:text})'));
    assert.ok(!html.includes('DISPATCH_API'), 'no direct tasks api');
    assert.ok(!html.includes('muse-dash-dispatch-token'), 'no localStorage token');
    assert.ok(!html.includes('dispPass'), 'no dispatch passcode field');
    assert.ok(!html.includes('Sign in to dispatch'), 'no second sign-in prompt');
    assert.ok(!html.includes('/tasks/auth'), 'no tasks auth call');
  });
}

test('proxy handlers still gate on dashboard session', () => {
  for (const f of ['api/dashboard/_dispatch.js',
                   'api/dashboard/_dispatch-status.js']) {
    assert.ok(read(f).includes('lib.requireUi(req, res)'), f);
  }
});
