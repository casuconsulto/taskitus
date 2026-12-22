// affect readout (track-1 slice B, shadow only, dec 21 2026):
// authed today/glance section only — public subset and view shell
// must never carry it; labels/arrows, never color alone; 390px grid.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { publicSubset } = require('../api/dashboard/_view-data');

test('public subset strips affect entirely', () => {
  const out = publicSubset({
    profile: { name: 'oz' }, agenda: {}, modules: [], basics: [],
    affect: { available: true, percentages: { uncertainty: 70 } },
    sectionsLive: { fetchedAt: 'x', weather: 'live', affect: 'live' },
  });
  assert.strictEqual(out.affect, undefined);
  assert.strictEqual(out.sectionsLive.affect, undefined);
  assert.ok(!JSON.stringify(out).includes('uncertainty'));
});

test('gated shell carries shadow-labeled readout, view shell does not', () => {
  const index = fs.readFileSync('index.html', 'utf8');
  const view = fs.readFileSync('view.html', 'utf8');
  const build = fs.readFileSync('build-shell.py', 'utf8');
  for (const s of [index, build]) {
    assert.match(s, /id="affectReadout"/);
    assert.match(s, /shadow, not in force/);
    assert.match(s, /state unavailable, last read/);
    assert.match(s, /affect-grid\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  }
  assert.ok(!view.includes('affectReadout'));
  assert.ok(!view.includes('renderAffect'));
  // rebuild cannot resurrect it in view or drop it from gated.
  assert.match(build, /view shell must not contain the authed-only affect readout/);
  assert.match(build, /affect_css \+ /);
  assert.match(build, /affect_js \+ auth_js/);
});
