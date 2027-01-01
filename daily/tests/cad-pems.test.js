'use strict';
/**
 * cad-pems ssr route tests. run: node --test tests/ (from daily/).
 *
 * ALL DATA HERE IS FIXTURE — invented entries, fake api base,
 * stubbed fetch. nothing in this file is real, deployed, or fetched
 * from prod. the real page renders whatever the api returns.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  renderCadPemsPage, chartSvg, latestReadout, groupByDay,
} = require('../api/_render-cad-pems');
const { makeCadPemsHandler } = require('../api/_cad-pems-handler');
process.env.CADS_API_BASE = 'https://fixture.invalid/cads';
process.env.LIFELOG_URL = 'https://fixture.invalid/lifelog.json';
const dailyRouter = require('../api/router');

const API = 'https://fixture.invalid/cads';
const LIFELOG_URL = 'https://fixture.invalid/lifelog.json';
const SITE = {
  url: 'https://daily.example/',
  siteName: 'daily',
  ogImage: { src: 'https://daily.example/assets/og-image.png', alt: 'fixture' },
  cssHref: '/assets/site.css',
  touchIcon: '/assets/apple-touch-icon.png',
  heading: 'daily',
  kicker: 'fixture',
};

/** fixture entries: full, partial (skip only), full with problem. */
const ENTRIES = [
  {
    id: 1, timestamp: '2026-01-01T12:00:00-06:00', date: '2026-01-01', time: '12:00 CST',
    CADS: { Cravings: 1, Anxiety: 2, Depression: 3, Skip: null },
    PEMS: { Physical: 'fixture physical', Emotional: 'fixture emotional', Mental: 'fixture mental', Spiritual: 'mostly' },
    process: 'fixture process <script>alert(1)</script>',
    note: null,
    problems: [{
      id: '2026-01-01-1', text: 'fixture open problem', status: 'open',
      cause_hypothesis: 'fixture cause', action_hypothesis: 'fixture action',
      followups: [{ time: '21:00 CST', still_there: true, tried: 'fixture try', worked: false, note: 'fixture note' }],
    }],
  },
  {
    id: 2, timestamp: '2026-01-02T01:14:00-06:00', date: '2026-01-02', time: '01:14 CST',
    CADS: { Cravings: null, Anxiety: null, Depression: null, Skip: 5 },
  },
  {
    id: 3, timestamp: '2026-01-03T12:00:00-06:00', date: '2026-01-03', time: '12:00 CST',
    CADS: { Cravings: 0, Anxiety: 1, Depression: 0, Skip: 1 },
    PEMS: { Physical: 'ok', Emotional: 'ok', Mental: 'ok', Spiritual: 'mostly' },
  },
];
const LIFELOG = [
  { date: '2026-01-02', time: '02:42 CST', timestamp: '2026-01-02T02:42:00-06:00', type: 'text', title: '⏭️ 1 — fixture', summary: 'fixture lifelog summary', body: 'fixture lifelog body' },
  { date: '2026-01-04', time: '09:00 CST', timestamp: '2026-01-04T09:00:00-06:00', type: 'text', summary: 'lifelog-only day fixture', body: 'no check-in this day' },
];

function render(over) {
  return renderCadPemsPage(Object.assign({
    entries: ENTRIES, lifelog: LIFELOG, apiBase: API, lifelogUrl: LIFELOG_URL, site: SITE,
  }, over || {}));
}

function mockRes() {
  return {
    statusCode: null, headers: {}, body: '', writableEnded: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; this.writableEnded = true; },
  };
}

test('page contains entries, ⏭️, pems, problems, lifelog — no js needed', () => {
  const html = render();
  assert.match(html, /fixture physical/);
  assert.match(html, /⏭️ discontent/);
  assert.match(html, /the battery/);
  assert.doesNotMatch(html, /⏭️ skip/);
  assert.match(html, /fixture open problem/);
  assert.match(html, /where from:/);
  assert.match(html, /fixture lifelog summary/);
  assert.match(html, /lifelog-only day fixture/); // day with no check-in still renders
  assert.match(html, /id="day-2026-01-04"/);
  assert.match(html, /still open/);
});

test('api data is escaped, never injected raw', () => {
  const html = render();
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;/);
});

test('alternate links + visible endpoint links for json/csv/txt', () => {
  const html = render();
  assert.match(html, /<link rel="alternate" type="application\/json" href="https:\/\/fixture\.invalid\/cads\/entries\.json"/);
  assert.match(html, /<link rel="alternate" type="text\/csv" href="https:\/\/fixture\.invalid\/cads\/entries\.csv"/);
  assert.match(html, /<link rel="alternate" type="text\/plain" href="https:\/\/fixture\.invalid\/cads\/entries\.txt"/);
  assert.match(html, />entries\.csv<\/a>/);
  assert.match(html, /og:image:width" content="1200"/);
});

test('partial entry renders; latest readout is last-known per dimension', () => {
  const latest = latestReadout(ENTRIES);
  assert.deepEqual(latest.Discontent, { value: 1, date: '2026-01-03' }); // historical Skip key
  assert.deepEqual(latest.Cravings, { value: 0, date: '2026-01-03' });
  // drop the last entry: discontent comes from the partial 1am entry,
  // cravings from the day before — four answers, different days.
  const earlier = latestReadout(ENTRIES.slice(0, 2));
  assert.deepEqual(earlier.Discontent, { value: 5, date: '2026-01-02' });
  assert.deepEqual(earlier.Cravings, { value: 1, date: '2026-01-01' });
  const html = render({ entries: ENTRIES.slice(0, 2) });
  assert.match(html, /⏭️ <b style="color:#00e5ff">5<\/b>/);
});

test('chart: one split graph positive top, 9 series, emoji default, nulls break lines', () => {
  const svg = chartSvg(ENTRIES);
  assert.equal((svg.match(/<svg/g) || []).length, 1);
  assert.deepEqual([...svg.matchAll(/data-half="(\w+)"/g)].map((m) => m[1]), ['positive', 'negative']);
  ['Cravings', 'NicotineCraving', 'Anxiety', 'Depression', 'Discontent',
   'Satisfaction', 'Comfort', 'Inspiration', 'Contentment'].forEach((k) => {
    assert.match(svg, new RegExp(`data-series="${k}"`));
  });
  ['#41ff70', '#ffb000', '#ff2e88', '#00e5ff'].forEach((c) => assert.ok(svg.includes(c), c));
  // positives unmeasured in fixtures: top half axes, no points
  const pos = svg.split('data-half="positive"')[1].split('data-half="negative"')[0];
  assert.doesNotMatch(pos, /pt-emoji/);
  // emoji points default + dots toggle; no legend row (readout chips are the legend)
  assert.doesNotMatch(svg, /class="legend"/);
  assert.match(svg, /data-marker-mode="emoji"/);
  assert.match(svg, /data-marker-toggle/);
  assert.match(svg, /class="pt-dot"/);
  assert.match(svg, /💉 craving/);
  // cravings: 1, null, 0 -> two lone dots, no polyline in that group
  const cravings = svg.split('data-series="Cravings"')[1].split('</g>')[0];
  assert.equal((cravings.match(/<circle/g) || []).length, 2);
  assert.doesNotMatch(cravings, /polyline/);
  // discontent (historical Skip key): null, 5, 1 -> segment + dots
  const discontent = svg.split('data-series="Discontent"')[1].split('</g>')[0];
  assert.match(discontent, /polyline/);
  assert.match(discontent, /⏭️ discontent 5/);
});

test('groupByDay merges lifelog-only days, newest first', () => {
  const days = groupByDay(ENTRIES, LIFELOG);
  assert.deepEqual(days.map((d) => d.date),
    ['2026-01-04', '2026-01-03', '2026-01-02', '2026-01-01']);
});

test('error state is honest: no entries, endpoint links present', () => {
  const html = render({ entries: [], lifelog: [], error: 'fixture outage' });
  assert.match(html, /didn't answer/);
  assert.match(html, /does not invent data/);
  assert.match(html, /entries\.json/);
  assert.doesNotMatch(html, /fixture physical/);
});

function stubFetch(map) {
  return async (url) => {
    if (!(url in map)) throw new Error(`unexpected fetch ${url}`);
    const v = map[url];
    if (v instanceof Error) throw v;
    return { ok: true, status: 200, json: async () => v };
  };
}

test('handler: 200 + edge cache headers + rendered entries', async () => {
  const handler = makeCadPemsHandler({
    site: SITE,
    env: { CADS_API_BASE: API, LIFELOG_URL },
    fetchImpl: stubFetch({
      [`${API}/entries.json`]: { entries: ENTRIES, measures: {} },
      [LIFELOG_URL]: { entries: LIFELOG },
    }),
  });
  const res = mockRes();
  await handler({ res, format: 'html', query: {}, params: {} });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['cache-control'], /s-maxage=60, stale-while-revalidate=300/);
  assert.match(res.body, /⏭️/);
  assert.match(res.body, /fixture lifelog summary/);
});

test('handler: api down -> 502 readable page, no-store, no fake entries', async () => {
  const handler = makeCadPemsHandler({
    site: SITE,
    env: { CADS_API_BASE: API, LIFELOG_URL },
    fetchImpl: stubFetch({ [`${API}/entries.json`]: new Error('connection refused') }),
  });
  const res = mockRes();
  await handler({ res, format: 'html', query: {}, params: {} });
  assert.equal(res.statusCode, 502);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.match(res.body, /entries\.json/);
});

test('handler: lifelog down -> 200 with absence stated', async () => {
  const handler = makeCadPemsHandler({
    site: SITE,
    env: { CADS_API_BASE: API, LIFELOG_URL },
    fetchImpl: stubFetch({
      [`${API}/entries.json`]: { entries: ENTRIES },
      [LIFELOG_URL]: new Error('gone'),
    }),
  });
  const res = mockRes();
  await handler({ res, format: 'html', query: {}, params: {} });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /lifelog didn't load/);
  assert.match(res.body, /fixture physical/);
});

test('handler: ?format=json|txt 307s to the canonical endpoint', async () => {
  const handler = makeCadPemsHandler({ site: SITE, env: { CADS_API_BASE: API, LIFELOG_URL } });
  let res = mockRes();
  await handler({ res, format: 'json', query: {}, params: {} });
  assert.equal(res.statusCode, 307);
  assert.equal(res.headers.location, `${API}/entries.json`);
  res = mockRes();
  await handler({ res, format: 'txt', query: {}, params: {} });
  assert.equal(res.headers.location, `${API}/entries.txt`);
});

test('daily router dispatches /, /cad-pems, and ?route=cad-pems', async () => {
  // env points at fixture.invalid (set above, before require): the
  // fetch fails, which still proves dispatch — 502 page, not 404.
  for (const url of ['/', '/cad-pems', '/api/router?route=cad-pems']) {
    const res = mockRes();
    await dailyRouter({ url }, res);
    assert.notEqual(res.statusCode, 404, url);
    assert.match(res.body, /the battery|didn't answer/);
  }
  const res = mockRes();
  await dailyRouter({ url: '/nope' }, res);
  assert.equal(res.statusCode, 404);
});

test('the battery: scores shape plots positives top half only, nulls gap', () => {
  const entries = [
    { id: 11, timestamp: '2026-01-05T12:00:00-06:00', date: '2026-01-05', time: '12:00 CST',
      scores: { Cravings: 2, NicotineCraving: 4, Anxiety: null, Depression: null, Discontent: 4,
        Satisfaction: 6, Comfort: null, Inspiration: 8, Contentment: null },
      CADS: { Cravings: 2, Anxiety: null, Depression: null, Discontent: 4 } },
    { id: 12, timestamp: '2026-01-06T12:00:00-06:00', date: '2026-01-06', time: '12:00 CST',
      scores: { Cravings: 1, NicotineCraving: 5, Anxiety: null, Depression: null, Discontent: null,
        Satisfaction: 7, Comfort: null, Inspiration: null, Contentment: 9 },
      CADS: { Cravings: 1, Anxiety: null, Depression: null, Discontent: null } },
  ];
  const svg = chartSvg(entries);
  const pos = svg.split('data-half="positive"')[1].split('data-half="negative"')[0];
  const neg = svg.split('data-half="negative"')[1];
  assert.match(pos, /😌 satisfaction 7/);
  assert.match(pos, /▶️ contentment 9/);
  assert.doesNotMatch(neg, /Satisfaction/);
  assert.doesNotMatch(pos, /data-series="Cravings"/);
  // comfort never measured: gap, not zeros
  const comfort = pos.split('data-series="Comfort"')[1].split('</g>')[0];
  assert.doesNotMatch(comfort, /pt-emoji|polyline/);
  // x tick labels under the bottom half only
  assert.doesNotMatch(pos, /y="380" class="axis"/);
  assert.match(svg, /y="380" class="axis"/);
  const html = render({ entries, lifelog: [] });
  assert.equal((html.match(/class="pair"/g) || []).length, 5);
  assert.equal((html.match(/class="cell"/g) || []).length, 9);
  assert.match(html, /averages — craving 1\.5 · nicotine craving 4\.5 · discontent 4\.0 \/ satisfaction 6\.5 · inspiration 8\.0 · contentment 9\.0/);
  assert.match(html, /highest — craving 2 · nicotine craving 5 · discontent 4 \/ satisfaction 7 · inspiration 8 · contentment 9/);
  assert.match(html, />✨ <b style=/); // entry chips emoji-labeled
  assert.equal(latestReadout(entries).Contentment.value, 9);
  // graph first, readout chips merged legend + isolate (oz dec 16)
  assert.ok(html.indexOf('battery-chart-svg') < html.indexOf('latest known'));
  assert.equal((html.match(/data-isolate=/g) || []).length, 9);
  assert.doesNotMatch(html, /class="legend"/);
});

test('embed identity in rendered head: canonical, theme-color, favicon, manifest', () => {
  // casu embed gate (kb/embed.md) validates index-static.html, which
  // is a snapshot of this render — the metadata must come from the
  // renderer, not be hand-injected into the snapshot (dec 21 2026:
  // regenerating the snapshot dropped hand-injected tags and the
  // prod gate blocked on embed-invalid).
  const html = render();
  assert.match(html, /<link rel="canonical" href="https:\/\/daily\.example\/" \/>/);
  assert.match(html, /<meta name="theme-color" content="#060606" \/>/);
  assert.match(html, /<link rel="icon" href="\/assets\/apple-touch-icon\.png" \/>/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
});

test('nicotine axis: dashed bottom series, annotation readable', () => {
  const entries = [
    { id: 71, timestamp: '2026-01-07T21:24:00-06:00', date: '2026-01-07',
      time: '21:24 CST',
      scores: { Cravings: null, NicotineCraving: 4, Anxiety: 1 },
      annotations: [{ text: 'craving 4 was nicotine craving (🚬), not 💉 craving' }] },
    { id: 72, timestamp: '2026-01-08T12:00:00-06:00', date: '2026-01-08',
      time: '12:00 CST', scores: { Cravings: 0, NicotineCraving: 3 } },
  ];
  const svg = chartSvg(entries);
  const neg = svg.split('data-half="negative"')[1];
  assert.match(neg, /🚬 nicotine craving 4/);
  assert.match(neg, /stroke-dasharray="7 4"/);
  const html = render({ entries, lifelog: [] });
  assert.match(html, /annotation:<\/strong> craving 4 was nicotine/);
  assert.match(html, /🚬 nicotine craving \/ 10/);
  assert.equal(latestReadout(entries).NicotineCraving.value, 3);
  assert.equal(latestReadout(entries).Cravings.value, 0);
});
