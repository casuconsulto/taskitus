// preview host (oz, dec 12, 2026): dashboard.preview gate failed 501
// because preview is static and api routes don't run there. fix: caddy
// on the preview vhost proxies auth/data/view-data to prod (same-origin
// cookie), blocks dispatch/ingest; shell shows preview banner and
// dispatch renders nothing on *.preview.casuconsulto.click.
// run: node --test tests/preview-host.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

for (const f of ['index.html', 'view.html']) {
  test(f + ': preview detection, banner, dispatch gated', () => {
    const html = read(f);
    assert.ok(html.includes('window.DASH_PREVIEW'), 'preview flag');
    assert.ok(html.includes('preview\\.casuconsulto\\.click'), 'host regex');
    assert.ok(html.includes('previewBadge'), 'banner');
    assert.ok(html.includes('dispatch disabled'), 'banner copy');
    assert.ok(html.includes('if(READONLY || window.DASH_PREVIEW)'),
      'dispatch guard');
  });
}

test('builder carries preview transform with fail-loud asserts', () => {
  const src = read('build-shell.py');
  assert.ok(src.includes('dispatch guard not found'));
  assert.ok(src.includes('preview_js'));
});
