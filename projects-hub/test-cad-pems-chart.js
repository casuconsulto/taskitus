#!/usr/bin/env node
/**
 * Time-series chart tests for the hub cad-pems renderer
 * (api/cad-pems/_render-cad-pems.js).
 *
 * oz, dec 11 2026: "the graph needs to become a time series one.
 * instead of graphing just days it becomes about graphing them at
 * the time they occurred in a rolling one month window."
 *
 * pins: x = real timestamp (two check-ins in a day plot apart),
 * window grows from the oldest entry until it spans 30 days, then
 * rolls (oz, dec 12 2026); ticks adapt to span, never outside the
 * data; null dimension = gap, >36h scored gap breaks
 * the segment, tooltip carries date + time, window-scoped stats.
 *
 * Run: node test-cad-pems-chart.js — exits non-zero on failure.
 */
'use strict';
const R = require('./api/cad-pems/_render-cad-pems');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL: ' + name + (detail ? ' — ' + detail : '')); }
}

const NOW = Date.parse('2026-12-11T18:31:00-06:00');
const entry = (ts, cads) => ({
  date: ts.slice(0, 10),
  time: ts.slice(11, 16) + ' CST',
  timestamp: ts,
  CADS: Object.assign({ Cravings: 0, Anxiety: 0, Depression: 0, Skip: null }, cads),
  PEMS: {},
});

// --- window math ---
const w = R.chartWindow([], NOW);
check('window is 30 days', w.end - w.start === 30 * 86400000);
check('window ends at now', w.end === NOW);
const future = R.chartWindow([entry('2026-12-12T01:00:00-06:00', {})], NOW);
check('single entry pads half a day each side',
  future.end - future.start === 86400000 &&
  future.start < Date.parse('2026-12-12T01:00:00-06:00'));
// growing window: left edge = first data, right = most recent
const grow = [
  entry('2026-11-23T12:00:00-06:00', {}),
  entry('2026-12-11T12:45:00-06:00', {}),
];
const gw = R.chartWindow(grow, NOW);
check('growing window starts at oldest entry',
  gw.start === Date.parse('2026-11-23T12:00:00-06:00'));
check('growing window ends at latest entry, not now',
  gw.end === Date.parse('2026-12-11T12:45:00-06:00'));
check('growing window not full', gw.full === false);
check('growing label says since', R.windowLabel(grow, NOW) === 'since nov 23',
  R.windowLabel(grow, NOW));
const fullEntries = [
  entry('2026-11-01T12:00:00-06:00', {}),
  entry('2026-12-11T12:45:00-06:00', {}),
];
const fw = R.chartWindow(fullEntries, NOW);
check('full window rolls: start = latest - 30d',
  fw.full === true && fw.end - fw.start === 30 * 86400000);
check('full label', R.windowLabel(fullEntries, NOW) === 'last 30 days');

// --- cutoff: older than 30 days is off the graph ---
const entries = [
  entry('2026-11-01T12:00:00-06:00', { Depression: 9 }), // 40d ago: out
  entry('2026-12-10T12:00:00-06:00', { Depression: 2 }),
  entry('2026-12-11T01:00:00-06:00', { Skip: 5 }),        // 1am partial
  entry('2026-12-11T12:45:00-06:00', { Depression: 0, Skip: 0 }),
];
const inWin = R.windowEntries(entries, NOW);
check('window excludes >30d entry', inWin.length === 3, 'got ' + inWin.length);
const svg = R.chartSvg(entries, NOW);
check('svg renders', svg.startsWith('<svg'));
check('old entry not plotted (no depression 9 tooltip)',
  !svg.includes('depression 9'));
check('aria names window label', svg.includes('last 30 days'));

// --- x is real time: same-day entries plot apart, ordered by time ---
const circles = [...svg.matchAll(/<circle cx="([\d.]+)"[^>]*><title>([^<]+)<\/title>/g)]
  .map((m) => ({ x: parseFloat(m[1]), title: m[2] }));
const skipPts = circles.filter((c) => c.title.startsWith('⏭️ skip'));
check('two skip points (1am + noon)', skipPts.length === 2);
check('1am skip plots left of noon skip', skipPts[0].x < skipPts[1].x,
  JSON.stringify(skipPts));
check('tooltip carries date + time',
  skipPts[0].title.includes('2026-12-11 01:00 CST'), skipPts[0].title);
// window here is dec 10 12:00 -> dec 11 12:45 (growing, span
// 1.03d): 11.75h apart on an 816px axis is most of the plot width.
const ew = R.chartWindow(entries, NOW);
const expectDx = (11.75 * 3600000) / (ew.end - ew.start) * 816;
check('same-day points separated by real elapsed time',
  Math.abs((skipPts[1].x - skipPts[0].x) - expectDx) < 1.5,
  'dx=' + (skipPts[1].x - skipPts[0].x) + ' expect ' + expectDx);

// --- ticks: adapt to span, never outside data range ---
const ticks = [...R.chartSvg(grow, NOW).matchAll(/<text x="[\d.]+" y="334" class="axis" text-anchor="(?:start|middle|end)">([^<]+)<\/text>/g)]
  .map((m) => m[1]);
check('short-span ticks are few', ticks.length >= 4 && ticks.length <= 6,
  JSON.stringify(ticks));
check('tick labels are month-day', ticks.every((t) => /^[A-Z][a-z]{2} \d{1,2}$/.test(t)),
  JSON.stringify(ticks));
check('first tick is first data day', ticks[0] === 'Nov 23', JSON.stringify(ticks));
const fullSvg = R.chartSvg(fullEntries, NOW);
const fullTicks = [...fullSvg.matchAll(/y="334" class="axis"[^>]*>([^<]+)</g)].map((m) => m[1]);
check('full window keeps ~5-day ticks (7)', fullTicks.length === 7,
  JSON.stringify(fullTicks));

// --- gaps: null dimension and >36h both break segments ---
const gappy = [
  entry('2026-12-01T12:00:00-06:00', { Anxiety: 1 }),
  entry('2026-12-02T12:00:00-06:00', { Anxiety: 2 }),
  entry('2026-12-05T12:00:00-06:00', { Anxiety: 3 }), // 72h gap
  entry('2026-12-06T12:00:00-06:00', { Anxiety: 4 }),
  entry('2026-12-07T12:00:00-06:00', { Anxiety: null }),
  entry('2026-12-08T12:00:00-06:00', { Anxiety: 5 }), // lone dot
];
const gsvg = R.chartSvg(gappy, NOW);
const anxietyGroup = gsvg.split('data-series="Anxiety"')[1].split('</g>')[0];
const segments = (anxietyGroup.match(/<polyline/g) || []).length;
check('>36h gap + null split anxiety into 2 segments', segments === 2,
  'segments=' + segments);
check('lone point after null still dots', anxietyGroup.includes('anxiety 5'));

// --- empty / single ---
check('no entries -> empty svg', R.chartSvg([], NOW) === '');
check('single old entry still charts (window ends at it)',
  R.chartSvg([entry('2026-10-01T12:00:00-06:00', {})], NOW).startsWith('<svg'));

// --- stats are window-scoped by the caller via windowEntries ---
const stats = R.dimensionStats(inWin);
check('window stats exclude old depression 9', stats.Depression.high === 2,
  'high=' + stats.Depression.high);
check('skip avg over non-null only', stats.Skip.avg === 2.5);

console.log(`cad-pems chart: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
