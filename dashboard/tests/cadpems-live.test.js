// live cadpems checks (dec 11, 2026): oz — "cadpems should be live
// and computed rather than pretendered yes", plus the ⏭️ skip series
// wired into the tracker. dec 16, 2026: the battery — eight
// dimensions (four negative + four positive inverses, discontent
// renamed from skip). pins: shaping (nulls stay null, legacy
// CADS/CAD derived, scores canonical, range/missed/latest computed,
// still-open problems ride through), stale-marked fallback, route
// wiring, and battery markers in both generated shells.
// run: node --test tests/cadpems-live.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const live = require(path.join(ROOT, 'api/dashboard/_cadpems-live.js'));

const PAYLOAD = {
  measures: { CADS: { Skip: "0-10, desire to change the way i'm feeling (⏭️)" } },
  entries: [
    { id: 1, date: '2026-12-02', timestamp: '2026-12-02T12:00:00-06:00',
      CADS: { Cravings: 0, Anxiety: 1, Depression: 2, Skip: null },
      PEMS: { Physical: 'tired' },
      problems: [{ id: 'p1', text: 'sleep schedule', status: 'open' }] },
    { id: 2, date: '2026-12-03', timestamp: '2026-12-03T12:00:00-06:00',
      CADS: { Cravings: 0, Anxiety: 0, Depression: 0, Skip: null },
      problems: [{ id: 'p2', text: 'port', status: 'resolved' }] },
    { id: 3, date: '2026-12-11', timestamp: '2026-12-11T12:45:00-06:00',
      CADS: { Cravings: 0, Anxiety: 0, Depression: 0, Skip: 5 },
      PEMS: { Physical: 'ok' } },
    { id: 4, date: '2026-12-15', timestamp: '2026-12-15T12:50:00-06:00',
      scores: { Cravings: 0, Anxiety: 1, Depression: 0, Discontent: 0,
        Satisfaction: 4, Comfort: 7, Inspiration: 9, Contentment: 7 },
      CADS: { Cravings: 0, Anxiety: 1, Depression: 0, Skip: 0, Discontent: 0 },
      PEMS: { Physical: 'ok' } },
    { id: 5, date: '2026-12-15', timestamp: '2026-12-15T20:00:00-06:00',
      scores: { Inspiration: 5 } },
  ],
};

test('shapeCadpems: battery scores canonical, nulls stay null', () => {
  const c = live.shapeCadpems(PAYLOAD);
  assert.strictEqual(c.entries[0].CADS.Skip, null);
  assert.strictEqual(c.entries[0].scores.Discontent, null);
  // historical positives are gaps, never zeros
  assert.strictEqual(c.entries[0].scores.Satisfaction, null);
  assert.strictEqual(c.entries[2].scores.Discontent, 5);
  assert.strictEqual(c.entries[2].CADS.Skip, 5);
  assert.deepStrictEqual(c.entries[3].scores,
    { Cravings: 0, Anxiety: 1, Depression: 0, Discontent: 0,
      Satisfaction: 4, Comfort: 7, Inspiration: 9, Contentment: 7 });
  assert.strictEqual(c.entries[4].scores.Inspiration, 5);
  assert.strictEqual(c.entries[4].scores.Comfort, null);
  assert.deepStrictEqual(c.entries[0].CAD,
    { Cravings: 0, Anxiety: 1, Depression: 2 });
  assert.deepStrictEqual(c.entries[1].PEMS, {});
  assert.strictEqual(c.source, 'cads-api-live');
});

test('shapeCadpems: range, missed, per-dimension latest computed', () => {
  const c = live.shapeCadpems(PAYLOAD);
  assert.deepStrictEqual(c.range, { start: '2026-12-02', end: '2026-12-15' });
  assert.ok(c.missed.includes('2026-12-04'));
  assert.ok(!c.missed.includes('2026-12-11'));
  assert.strictEqual(c.latest.Discontent.value, 0);
  assert.strictEqual(c.latest.Discontent.date, '2026-12-15');
  assert.strictEqual(c.latest.Anxiety.value, 1);
  // partial ✨-only entry updates inspiration, nothing else
  assert.strictEqual(c.latest.Inspiration.value, 5);
  assert.strictEqual(c.latest.Comfort.value, 7);
  assert.strictEqual(c.latest.Satisfaction.value, 4);
  assert.strictEqual(c.latest.Contentment.value, 7);
});

test('shapeCadpems: still-open problems ride through, closed stay closed', () => {
  const c = live.shapeCadpems(PAYLOAD);
  const open = c.entries.flatMap((e) => e.problems || [])
    .filter((p) => p.status === 'open');
  assert.deepStrictEqual(open.map((p) => p.id), ['p1']);
});

test('withLiveCadpems: live merge marks live, snapshot replaced', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => PAYLOAD });
  const r = await live.withLiveCadpems(
    { cadpems: { entries: [] } }, { fetchImpl });
  assert.strictEqual(r.live, true);
  assert.strictEqual(r.data.cadpemsLive.live, true);
  assert.strictEqual(r.data.cadpems.entries.length, 5);
});

test('withLiveCadpems: upstream failure -> snapshot, marked stale', async () => {
  const fetchImpl = async () => { throw new Error('down'); };
  const snap = { cadpems: { entries: [{ date: '2026-12-01' }] } };
  const r = await live.withLiveCadpems(snap, { fetchImpl });
  assert.strictEqual(r.live, false);
  assert.strictEqual(r.data.cadpemsLive.stale, true);
  assert.strictEqual(r.data.cadpems, snap.cadpems);
});

test('routes wire live cadpems + header; view subset carries marker', () => {
  for (const f of ['api/dashboard/_data.js', 'api/dashboard/_view-data.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(src.includes('withLiveCadpems'), f);
    assert.ok(src.includes('X-Dashboard-Cadpems'), f);
  }
  const view = fs.readFileSync(
    path.join(ROOT, 'api/dashboard/_view-data.js'), 'utf8');
  assert.ok(view.includes('cadpemsLive'), 'view liveness marker');
});

test('generated shells carry the battery', () => {
  for (const f of ['index.html', 'view.html']) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(html.includes('the battery'), f + ' battery section name');
    for (const dim of ['Discontent', 'Satisfaction', 'Comfort',
      'Inspiration', 'Contentment']) {
      assert.ok(html.includes(dim), f + ' ' + dim);
    }
    assert.ok(html.includes('#00e5ff'), f + ' discontent cyan');
    assert.ok(html.includes('#a4e8b0'), f + ' satisfaction pair color');
    assert.ok(!html.includes('CADS / PEMS'), f + ' old section name gone');
  }
});

// oz, dec 11 2026: "the graph needs to become a time series one...
// graphing them at the time they occurred in a rolling one month
// window." shell markers pin the rebuild against regressing to
// day buckets; behavior is pinned in jsdom
// (~/workspace/jsdom-test/test-dashboard-cads-timeseries.js).
// oz, dec 12 2026: window grows from the oldest entry until it
// spans 30 days, then rolls; label says "since <first day>".
test('generated shells carry the growing/rolling time series', () => {
  for (const f of ['index.html', 'view.html']) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(html.includes('windowLabel'), f + ' window label');
    assert.ok(html.includes('last 30 days'), f + ' full-window label');
    assert.ok(html.includes('no check-ins in this window'),
      f + ' empty note');
    assert.ok(!html.includes('no check-in</text>'),
      f + ' missed-day labels gone');
  }
});

// oz, dec 16 2026: one large graph split in half, positive four on
// top, negative four on bottom, emoji glyph markers by default
// (supersedes the dec 14 two-panel negative-on-top dot layout).
// pins follow the space-export implementation (buildSplitChart,
// rebuilt dec 16 07:08 cst, live on preview since): graph first,
// merged chip legend/readout with solo isolate, emoji markers
// default with dots toggle, compact names-only stats.
test('generated shells carry the split-half emoji battery graph', () => {
  for (const f of ['index.html', 'view.html']) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(html.includes('buildSplitChart'), f + ' one split graph');
    assert.ok(!html.includes('buildPanel'), f + ' two-panel builder gone');
    assert.ok(html.includes('markers: emoji'),
      f + ' emoji markers default');
    assert.ok(html.includes('mk-emoji'), f + ' emoji glyph points');
    assert.ok(html.includes('markers-dots'), f + ' dots toggle');
    assert.ok(!html.includes('points are dots'), f + ' dot-default gone');
    const pos = html.indexOf('chart-panel-title" style="margin-top:12px">positive');
    const neg = html.indexOf('chart-panel-title">negative');
    assert.ok(pos !== -1 && neg !== -1 && pos < neg,
      f + ' positive half on top');
    assert.ok(html.includes('readout chip-legend'),
      f + ' merged chip legend/readout');
    assert.ok(html.includes('data-chip='), f + ' isolate chips');
  }
});
