// kanban board strip (oz, dec 12, 2026): needs-you area columns +
// still-on-the-board column in one horizontal snap-scroll strip;
// board column collapsible, persisted per-device. pins structure in
// builder + generated shells, and interaction via jsdom when available.
// run: node --test tests/kanban-board.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('builder carries kanban transform', () => {
  const src = read('build-shell.py');
  for (const m of ['kanban-strip', 'scroll-snap-type:x mandatory',
    'boardCollapseBtn', 'muse-dash-kanban-board-collapsed',
    'kanban-collapsed', 'display:contents'])
    assert.ok(src.includes(m), m);
});

for (const f of ['index.html', 'view.html']) {
  test(f + ': strip wraps needs + board, collapse btn, lowercase heads', () => {
    const html = read(f);
    const strip = html.indexOf('id="kanbanStrip"');
    assert.ok(strip > -1 && strip < html.indexOf('id="needsYouLocation"'));
    assert.ok(html.indexOf('id="stillOnBoardLocation"') > strip);
    assert.ok(html.indexOf('id="emptyState"') > html.indexOf('id="stillOnBoardLocation"'));
    assert.ok(html.includes('id="boardCollapseBtn"'));
    assert.ok(html.includes('>needs you</h3>') && html.includes('>still on the board</h3>'));
    assert.ok(html.includes('scroll-snap-align:start'));
    assert.ok(html.includes('position:sticky'), 'sticky column headers');
  });
}

test('view shell: no dispatch affordances added by kanban', () => {
  const html = read('view.html');
  assert.ok(!html.includes('id="gate"'));
  assert.ok(html.includes('window.DASH_READONLY = true'));
});

test('jsdom: board collapse toggles + persists', (t) => {
  let JSDOM;
  try { ({ JSDOM } = require('/home/hatch/workspace/jsdom-test/node_modules/jsdom')); }
  catch { t.skip('jsdom unavailable'); return; }
  const html = read('view.html');
  const dom = new JSDOM(html, { url: 'https://dashboard.preview.casuconsulto.click/view',
    runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) { w.fetch = () => new Promise(() => {}); } });
  const d = dom.window.document;
  const sec = d.getElementById('stillOnBoardLocation');
  const btn = d.getElementById('boardCollapseBtn');
  assert.ok(sec && btn && d.getElementById('kanbanStrip'));
  assert.strictEqual(sec.classList.contains('kanban-collapsed'), false);
  btn.click();
  assert.strictEqual(sec.classList.contains('kanban-collapsed'), true);
  assert.strictEqual(btn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(dom.window.localStorage.getItem('muse-dash-kanban-board-collapsed'), '1');
  btn.click();
  assert.strictEqual(sec.classList.contains('kanban-collapsed'), false);
  assert.strictEqual(dom.window.localStorage.getItem('muse-dash-kanban-board-collapsed'), '0');
});
