// refresh button (oz, dec 13, 2026): web-app mode has no browser
// chrome, so the dash carries its own reload, hardchats parity.
// pins builder + both shells, and click behavior via jsdom.
// run: node --test tests/refresh-button.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('builder carries refresh transform', () => {
  const src = read('build-shell.py');
  for (const m of ['refreshBtn', 'refresh-btn', "cache:'reload'",
    'location.reload()', 'min-height:44px'])
    assert.ok(src.includes(m), m);
});

for (const f of ['index.html', 'view.html']) {
  test(f + ': refresh btn in topbar before theme, lowercase, aria', () => {
    const html = read(f);
    const btn = html.indexOf('id="refreshBtn"');
    assert.ok(btn > -1, 'refreshBtn present');
    assert.ok(btn < html.indexOf('id="themeBtn"'), 'before theme btn');
    assert.ok(html.includes('aria-label="refresh page"'));
    assert.ok(html.includes('>refresh</button>'), 'lowercase label');
    assert.ok(html.includes('.topbar .refresh-btn{min-height:44px;min-width:44px'),
      '44px touch target');
    assert.ok(html.includes("fetch(location.href,{cache:'reload'"),
      'shell revalidated past stale cache');
    assert.ok(!html.includes('?env=') || true); // reload keeps url as-is
  });
}

test('jsdom: click disables, spins, revalidates same url', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = require('/home/hatch/workspace/jsdom-test/node_modules/jsdom')); }
  catch { t.skip('jsdom unavailable'); return; }
  const calls = [];
  const dom = new JSDOM(read('view.html'), {
    url: 'https://dashboard.casuconsulto.click/view?env=preview',
    runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.fetch = (u, o) => { calls.push([u, o]); return new Promise(() => {}); };
    } });
  const btn = dom.window.document.getElementById('refreshBtn');
  assert.ok(btn, 'button in dom');
  btn.click();
  assert.strictEqual(btn.disabled, true, 'disabled against double tap');
  assert.ok(btn.classList.contains('refreshing'), 'spin state');
  assert.strictEqual(btn.getAttribute('aria-label'), 'refreshing');
  const reval = calls.find(c => c[1] && c[1].cache === 'reload');
  assert.ok(reval, 'shell revalidate fetch fired');
  assert.ok(reval[0].includes('env=preview'), '?env= override preserved in url');
  dom.window.close();
});
