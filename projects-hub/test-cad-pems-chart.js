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
 * the battery (oz, dec 14 2026): two stacked panels sharing the
 * window, positives bottom only, discontent label replaces skip
 * while historical Skip-keyed entries still plot, positive nulls
 * are gaps not zeros, emoji points + dots toggle, legend per
 * panel, readout/stats/chips eight-wide grouped by pair.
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
check('chart block renders', svg.startsWith('<div class="battery-chart"'));
check('one graph split in half (oz dec 16)', (svg.match(/data-half=/g) || []).length === 2 && svg.indexOf('data-half="positive"') < svg.indexOf('data-half="negative"'));
check('one svg, shared time axis', (svg.match(/<svg /g) || []).length === 1);
check('old entry not plotted (no depression 9 tooltip)',
  !svg.includes('depression 9'));
check('aria names window label', svg.includes('last 30 days'));

// --- x is real time: same-day entries plot apart, ordered by time ---
const circles = [...svg.matchAll(/<circle class="pt-dot" cx="([\d.]+)"[^>]*><title>([^<]+)<\/title>/g)]
  .map((m) => ({ x: parseFloat(m[1]), title: m[2] }));
const skipPts = circles.filter((c) => c.title.startsWith('⏭️ discontent'));
check('two discontent points (1am + noon, historical Skip key)', skipPts.length === 2);
check('1am discontent plots left of noon discontent', skipPts[0].x < skipPts[1].x,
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
const ticks = [...R.chartSvg(grow, NOW).matchAll(/<text x="[\d.]+" y="380" class="axis" text-anchor="(?:start|middle|end)">([^<]+)<\/text>/g)]
  .map((m) => m[1]);
check('short-span ticks are few', ticks.length >= 4 && ticks.length <= 6,
  JSON.stringify(ticks));
check('tick labels are month-day', ticks.every((t) => /^[A-Z][a-z]{2} \d{1,2}$/.test(t)),
  JSON.stringify(ticks));
check('first tick is first data day', ticks[0] === 'Nov 23', JSON.stringify(ticks));
const fullSvg = R.chartSvg(fullEntries, NOW);
const fullTicks = [...fullSvg.matchAll(/y="380" class="axis"[^>]*>([^<]+)</g)].map((m) => m[1]);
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
  R.chartSvg([entry('2026-10-01T12:00:00-06:00', {})], NOW).includes('<svg'));

// --- stats are window-scoped by the caller via windowEntries ---
const stats = R.dimensionStats(inWin);
check('window stats exclude old depression 9', stats.Depression.high === 2,
  'high=' + stats.Depression.high);
check('discontent avg over non-null only (Skip key read)', stats.Discontent.avg === 2.5);

// --- the battery: scores shape, panels, emoji points, legend ---
const scored = (ts, scores) => ({
  date: ts.slice(0, 10), time: ts.slice(11, 16) + ' CST', timestamp: ts,
  scores: Object.assign({
    Cravings: null, NicotineCraving: null, Anxiety: null, Depression: null, Discontent: null,
    Satisfaction: null, Comfort: null, Inspiration: null, Contentment: null,
  }, scores),
  CADS: { Cravings: null, Anxiety: null, Depression: null, Discontent: null },
  PEMS: {},
});
const batteryEntries = [
  scored('2026-12-10T12:00:00-06:00', { Cravings: 2, NicotineCraving: 4, Satisfaction: 6, Comfort: 7 }),
  scored('2026-12-11T12:00:00-06:00', { Cravings: 1, NicotineCraving: 5, Satisfaction: 8, Inspiration: 9 }),
  // legacy CADS with Discontent key, no scores at all
  { date: '2026-12-11', time: '18:00 CST', timestamp: '2026-12-11T18:00:00-06:00',
    CADS: { Cravings: 0, Anxiety: 1, Depression: 0, Discontent: 3 }, PEMS: {} },
];
const bsvg = R.chartSvg(batteryEntries, NOW);
const posPanel = bsvg.split('data-half="positive"')[1].split('data-half="negative"')[0];
const negPanel = bsvg.split('data-half="negative"')[1];
check('positives plot in top half only',
  posPanel.includes('data-series="Satisfaction"') &&
  posPanel.includes('😌 satisfaction 8') &&
  !negPanel.includes('Satisfaction') && !negPanel.includes('😌 satisfaction'));
check('negatives plot in bottom half only',
  negPanel.includes('data-series="Cravings"') && !posPanel.includes('data-series="Cravings"'));
check('nicotine plots bottom, dashed, needle distinct',
  negPanel.includes('data-series="NicotineCraving"') &&
  negPanel.includes('🚬 nicotine craving 5') &&
  negPanel.includes('stroke-dasharray="7 4"') &&
  !posPanel.includes('NicotineCraving'));
check('CADS Discontent key plots', negPanel.includes('⏭️ discontent 3'));
check('discontent label replaces skip', !bsvg.includes('⏭️ skip') &&
  bsvg.includes('⏭️ discontent'));
check('halves labeled, emoji + name in aria (legend merged into readout chips, oz dec 16)',
  bsvg.includes('aria-label="negative dimensions"') &&
  bsvg.includes('aria-label="positive dimensions"') &&
  bsvg.includes('💉 craving') && bsvg.includes('⏭️ discontent') &&
  bsvg.includes('😌 satisfaction') && bsvg.includes('🫠 comfort') &&
  bsvg.includes('✨ inspiration') && bsvg.includes('▶️ contentment'));
check('isolate affordance present (readout chips isolate, oz dec 16)',
  bsvg.includes('data-isolate-all') &&
  bsvg.includes('click a readout chip below to isolate a series'));
check('x tick labels once, under the split graph',
  (bsvg.match(/y="380" class="axis"/g) || []).length >= 2 &&
  !posPanel.includes('y="380"'));
check('emoji points are the default markers',
  bsvg.includes('data-marker-mode="emoji"') &&
  (bsvg.match(/class="pt-emoji"/g) || []).length >= 8 &&
  bsvg.includes('>😌<title>'));
check('dots/emoji toggle present, both marker types in svg',
  bsvg.includes('data-marker-toggle') && bsvg.includes('points: emoji') &&
  bsvg.includes('class="pt-dot"') && bsvg.includes('class="pt-emoji"'));
// positive nulls are gaps, not zeros: contentment never measured
const contentment = posPanel.split('data-series="Contentment"')[1].split('</g>')[0];
check('unmeasured positive = gap, no zero points',
  !contentment.includes('pt-emoji') && !contentment.includes('polyline'));
check('positive stats count only measured',
  R.dimensionStats(batteryEntries).Satisfaction.count === 2 &&
  R.dimensionStats(batteryEntries).Contentment.count === 0 &&
  R.dimensionStats(batteryEntries).Contentment.avg === null);
check('latest readout covers all nine',
  R.latestReadout(batteryEntries).Inspiration.value === 9 &&
  R.latestReadout(batteryEntries).Contentment === null &&
  R.latestReadout(batteryEntries).Discontent.value === 3 &&
  R.latestReadout(batteryEntries).NicotineCraving.value === 5);
// shared window/x: same-timestamp pair points share an x across panels
const cxOf = (panel, label) => {
  const m = panel.match(new RegExp('<circle class="pt-dot" cx="([\\d.]+)"[^>]*><title>' + label));
  return m && parseFloat(m[1]);
};
check('pair points share x across the split',
  cxOf(negPanel, '💉 craving 2') === cxOf(posPanel, '😌 satisfaction 6'));
// empty bottom panel is honest: axes + legend, no points, no hiding
const negOnly = R.chartSvg([entry('2026-12-11T12:00:00-06:00', { Skip: 4 })], NOW);
const emptyPos = negOnly.split('data-half="positive"')[1].split('data-half="negative"')[0];
check('empty positive half keeps axes, no fabricated points',
  emptyPos.includes('data-series="Contentment"') &&
  !emptyPos.includes('pt-emoji'));
// density: glyph shrinks when a panel fills up
const dense = Array.from({ length: 60 }, (_, i) =>
  scored(`2026-12-${String(1 + Math.floor(i / 6)).padStart(2, '0')}T${String(8 + (i % 6) * 2).padStart(2, '0')}:00:00-06:00`,
    { Cravings: 1, Anxiety: 2, Depression: 3, Discontent: 4 }));
const denseSvg = R.chartSvg(dense, NOW);
const glyphs = [...denseSvg.matchAll(/class="pt-emoji"[^>]*font-size="([\d.]+)"/g)]
  .map((m) => parseFloat(m[1]));
check('dense panel shrinks emoji glyphs', glyphs.length > 200 &&
  Math.max.apply(null, glyphs) <= 10, 'glyph=' + Math.max.apply(null, glyphs));
// full page: battery name, 8 readout cells pair-grouped, 8 chips
const page = R.renderCadPemsPage({
  entries: [scored('2026-12-11T12:00:00-06:00',
    { Cravings: 1, NicotineCraving: 4, Anxiety: 2, Depression: 3, Discontent: 4,
      Satisfaction: 5, Comfort: 6, Inspiration: 7, Contentment: 8 })],
  lifelog: [], apiBase: 'https://fixture.invalid/cads',
  lifelogUrl: 'https://fixture.invalid/lifelog.json',
  site: { url: 'https://fixture.invalid/cad-pems/', heading: 'daily' },
});
check('page says the battery, not cads/skip',
  page.includes('the battery') && !page.includes('⏭️ skip'));
check('readout has 9 cells in 5 pair groups (nicotine solo)',
  (page.match(/class="pair"/g) || []).length === 5 &&
  (page.match(/class="cell"/g) || []).length === 9 &&
  page.includes('🚬 nicotine craving / 10') &&
  page.includes('▶️ contentment / 10'));
check('window stats cover all nine, names only compact (oz dec 16)',
  page.includes('averages —') && page.includes('nicotine craving 4.0') && page.includes('satisfaction 5.0') &&
  page.includes('contentment 8.0') && !page.includes('😌 satisfaction avg'));
check('entry log chips are 9 emoji-labeled',
  ['💉', '🚬', '😬', '😔', '⏭️', '😌', '🫠', '✨', '▶️'].every((e) =>
    page.includes(`>${e} <b style=`)));

console.log(`cad-pems chart: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
