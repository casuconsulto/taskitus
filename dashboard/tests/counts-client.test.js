// counts are client-side only (oz dec 18 2026): start dates in shell,
// browser computes; server sends starts, never baked counts.
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
for (const f of ['index.html', 'view.html']) {
  const s = fs.readFileSync(f, 'utf8');
  assert.ok(s.includes("var SOBER_START = '2026-09-14'"), f);
  assert.ok(s.includes("var NICOTINE_START = '2026-11-03'"), f);
  assert.ok(s.includes('applyDerivedCounts'), f);
  assert.ok(s.includes('Math.round((todayUtc-startUtc)/86400000)+1'), f + ' formula');
  assert.ok(!s.includes('mt=String(mod.title)'), f + ' no baked fallback');
}
const api = fs.readFileSync('api/dashboard/_sections-live.js', 'utf8');
assert.ok(api.includes('soberStart: SOBER_START'));
assert.ok(!/days sober`/.test(api) && !api.includes('Sober day ${'), 'server must not bake counts');
// formula: dec 18 2026 = 96 sober / 46 nicotine-free; shifted date moves.
const day = (start, today) => Math.round((today - Date.UTC(...start.split('-').map((v,i)=>i===1?v-1:+v))) / 86400000) + 1;
assert.strictEqual(day('2026-09-14', Date.UTC(2026,11,18)), 96);
assert.strictEqual(day('2026-11-03', Date.UTC(2026,11,18)), 46);
assert.strictEqual(day('2026-09-14', Date.UTC(2027,0,18)), 127);
console.log('counts-client: all pass');
