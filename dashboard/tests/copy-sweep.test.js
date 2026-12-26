// tell-not-show copy guard (oz dec 26, 2026): finished dashboard copy
// shows the thing itself — no section-purpose narration, mechanism
// explanation, internal slugs, or status reassurance. pins the phrases
// cut in the dec 26 sweep out of both shells and the api copy sources.
// run: node --test tests/copy-sweep.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const BANNED = [
  'everything your Muse is doing for you today',
  'Pending your input or work',
  'not waiting on you',
  'A little space for what',
  'A minute for you',
  "leave times and buses for today",
  'A snapshot of your day',
  'Updates when Muse republishes',
  'Spaces shared with you can appear here',
  'snapshot from GitHub',
  'stalled and blocked projects first',
  'full history mirrors the tracker',
  'one graph, split in half',
  'the daily log is live',
  'One place for both counts',
  'Sab is a writer',
  'phone-first web interface',
  '(shared-audio-dropbox)',
  'basically IOP time',
  'likely home group',
  'Daily check-in prompt around noon',
  'Standing schedule',
];

for (const file of ['index.html', 'view.html',
  'api/dashboard/shared.json', 'api/dashboard/_sections-live.js',
  'api/dashboard/_agenda-live.js', 'api/dashboard/_base.js',
  'api/dashboard/_tasks-live.js']) {
  test(`${file}: no tell-not-show copy`, () => {
    const src = read(file);
    for (const phrase of BANNED) {
      assert.ok(!src.includes(phrase), `${file} still carries: ${phrase}`);
    }
  });
}

test('shared entry: folder + lullaby tracks, no gloss', () => {
  const shared = JSON.parse(read('api/dashboard/shared.json'));
  assert.strictEqual(shared[0].detail,
    '“oz + sab audio drops” · lullaby folder: 6 Lullabye tracks from when Sab was a baby');
});

test('build-shell carries the sweep so rebuilds keep it', () => {
  const src = read('build-shell.py');
  assert.ok(src.includes('tell-not-show copy sweep'), 'sweep block present');
  assert.ok(src.includes('tap a chip to isolate its series'), 'battery note short form');
});
