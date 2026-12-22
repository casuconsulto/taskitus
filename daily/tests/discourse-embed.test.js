'use strict';
/**
 * translated from tests/spec/discourse-embed.ptest
 * source sha256: 5eb966c9e40bbf51523595867caaca980c94c05cbe072acc13fc6f7f77810cab
 * generator: tacitus, dec 21 2026. amend the case, not this file alone.
 * run: node --test tests/ (from daily/).
 *
 * ALL DATA HERE IS FIXTURE — invented entries/discourses, fake api
 * bases, stubbed fetch. nothing real is fetched.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { renderCadPemsPage } = require('../api/_render-cad-pems');
const { makeCadPemsHandler } = require('../api/_cad-pems-handler');

const API = 'https://fixture.invalid/cads';
const LIFELOG_URL = 'https://fixture.invalid/lifelog.json';
const DISCOURSE = 'https://fixture.invalid/discourse';
const SITE = {
  url: 'https://daily.example/', siteName: 'daily',
  ogImage: { src: 'https://daily.example/assets/og-image.png', alt: 'fixture' },
  cssHref: '/assets/site.css', touchIcon: '/assets/apple-touch-icon.png',
  heading: 'daily', kicker: 'fixture',
};
const ENTRIES = [20, 7].map((id) => ({
  id, timestamp: `2026-01-${id === 20 ? '20' : '07'}T12:00:00-06:00`,
  date: `2026-01-${id === 20 ? '20' : '07'}`, time: '12:00 CST',
  scores: { Anxiety: 2 }, note: `fixture entry ${id}`,
}));

function fragmentHtml(id) {
  return `<section class="discourse" style="color:var(--discourse-text,var(--text,inherit))">`
    + `<h3>discourse — fixture title ${id}</h3><p>fixture summary ${id}</p>`
    + `<details><summary>turn-by-turn history (1 turns)</summary><p>fixture turn ${id}</p></details>`
    + `<p><small><a href="/discourse/dsc_fixture${id}.json">json</a> · `
    + `<a href="/discourse/dsc_fixture${id}.txt">txt</a> · `
    + `<a href="/discourse/dsc_fixture${id}/turns.json">turns json</a></small></p>`
    + `<form method="post" action="/discourse/dsc_fixture${id}/commentary">`
    + `<textarea name="text" required maxlength="4000"></textarea>`
    + `<button type="submit">leave commentary</button></form></section>`;
}

function discourseRecord(entryId) {
  return {
    id: `dsc_fixture${entryId}`, visibility: 'public',
    subject: { property: 'cads', subject_type: 'entry', subject_id: String(entryId) },
    fragment_url: `/discourse/dsc_fixture${entryId}/fragment.html`,
  };
}

/** stub fetch routing cads + lifelog + discourse fixture urls. */
function stubFetch(opts) {
  const o = opts || {};
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (url === `${API}/entries.json`) return jsonRes({ entries: ENTRIES });
    if (url === LIFELOG_URL) return jsonRes({ entries: [] });
    if (url.startsWith(DISCOURSE)) {
      if (o.discourseDown) throw new Error('connection refused');
      if (o.discourseSlow) return new Promise(() => {});
      if (url === `${DISCOURSE}/property/cads.json`) {
        return jsonRes({ property: 'cads', discourses: (o.subjectIds || []).map(discourseRecord) });
      }
      const bySubject = url.match(/by-subject\?property=cads&subject_type=entry&subject_id=(\d+)/);
      if (bySubject) {
        const id = Number(bySubject[1]);
        const found = (o.subjectIds || []).includes(id);
        return jsonRes({ discourses: found ? [discourseRecord(id)] : [] });
      }
      const frag = url.match(/dsc_fixture(\d+)\/fragment\.html/);
      if (frag) return textRes(o.junkFragment ? '<p>junk</p>' : fragmentHtml(frag[1]));
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  impl.calls = calls;
  return impl;
}
function jsonRes(v) { return { ok: true, status: 200, json: async () => v, text: async () => JSON.stringify(v) }; }
function textRes(v) { return { ok: true, status: 200, json: async () => { throw new Error('not json'); }, text: async () => v }; }
function mockRes() {
  return {
    statusCode: null, headers: {}, body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; },
  };
}
async function loadPage(fetchImpl, envOver) {
  const handler = makeCadPemsHandler({
    site: SITE, fetchImpl,
    env: Object.assign({
      CADS_API_BASE: API, LIFELOG_URL, DISCOURSE_API_BASE: DISCOURSE,
    }, envOver || {}),
  });
  const res = mockRes();
  await handler({ res, format: 'html', query: {}, params: {} });
  return res;
}

test('ptest hash matches translated test header', () => {
  const src = fs.readFileSync(path.join(__dirname, 'spec', 'discourse-embed.ptest'));
  assert.equal(crypto.createHash('sha256').update(src).digest('hex'),
    '5eb966c9e40bbf51523595867caaca980c94c05cbe072acc13fc6f7f77810cab');
});

test('public discourse embeds in its entry, twins absolute, no js needed', async () => {
  const res = await loadPage(stubFetch({ subjectIds: [20] }));
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /fixture summary 20/);
  assert.match(res.body, /turn-by-turn history/);
  assert.match(res.body, /fixture turn 20/);
  // summary is in the ssr html itself (details element, no script gate)
  assert.match(res.body, /<details><summary>turn-by-turn/);
  // twins + form rewritten onto the discourse origin, never relative
  assert.match(res.body, /href="https:\/\/fixture\.invalid\/discourse\/dsc_fixture20\.json"/);
  assert.match(res.body, /href="https:\/\/fixture\.invalid\/discourse\/dsc_fixture20\.txt"/);
  assert.match(res.body, /href="https:\/\/fixture\.invalid\/discourse\/dsc_fixture20\/turns\.json"/);
  assert.match(res.body, /action="https:\/\/fixture\.invalid\/discourse\/dsc_fixture20\/commentary"/);
  assert.doesNotMatch(res.body, /(href|action)="\/discourse\//);
  // fragment sits inside entry 20's day block, after its note
  assert.ok(res.body.indexOf('fixture entry 20') < res.body.indexOf('fixture summary 20'));
});

test('embed generalizes per entry, not hardcoded to the founding entry', async () => {
  const fetchImpl = stubFetch({ subjectIds: [7] });
  const res = await loadPage(fetchImpl);
  assert.match(res.body, /fixture summary 7/);
  assert.doesNotMatch(res.body, /fixture summary 20/);
  assert.ok(fetchImpl.calls.some((u) => u.includes('by-subject') && u.includes('subject_id=7')));
});

test('discourse api down fails open: 200, entries, no placeholder leak', async () => {
  const res = await loadPage(stubFetch({ discourseDown: true }));
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /fixture entry 20/);
  assert.doesNotMatch(res.body, /class="discourse"/);
  assert.doesNotMatch(res.body, /discourse —/);
});

test('discourse api slow fails open within a bound', async () => {
  const started = Date.now();
  const res = await loadPage(stubFetch({ discourseSlow: true }),
    { DISCOURSE_TIMEOUT_MS: '150' });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /fixture entry 20/);
  assert.doesNotMatch(res.body, /class="discourse"/);
  assert.ok(Date.now() - started < 3000, 'page must not hang on discourse');
});

test('private or absent discourse renders nothing', async () => {
  const res = await loadPage(stubFetch({ subjectIds: [] }));
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /class="discourse"/);
  assert.doesNotMatch(res.body, /discourse —/);
});

test('discourse for an entry not on the page is not fetched or rendered', async () => {
  const fetchImpl = stubFetch({ subjectIds: [999] });
  const res = await loadPage(fetchImpl);
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /fixture summary 999/);
  assert.ok(!fetchImpl.calls.some((u) => u.includes('subject_id=999')));
});

test('malformed fragment fails open, junk omitted', async () => {
  const res = await loadPage(stubFetch({ subjectIds: [20], junkFragment: true }));
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /fixture entry 20/);
  assert.doesNotMatch(res.body, /<p>junk<\/p>/);
});

test('fragment inherits daily theme vars and caps width for 390px', async () => {
  const res = await loadPage(stubFetch({ subjectIds: [20] }));
  assert.match(res.body, /\.discourse\{[^}]*--discourse-text:var\(--ink\)/);
  assert.match(res.body, /\.discourse\{[^}]*--discourse-bg:var\(--surface\)/);
  assert.match(res.body, /\.discourse\{[^}]*--discourse-border:var\(--line-strong\)/);
  assert.match(res.body, /\.discourse\{[^}]*max-width:100%/);
  assert.match(res.body, /\.discourse\{[^}]*box-sizing:border-box/);
  assert.match(res.body, /\.discourse\{[^}]*overflow-wrap:anywhere/);
});

test('renderer without a discourse map renders no discourse section', () => {
  const html = renderCadPemsPage({
    entries: ENTRIES, lifelog: [], apiBase: API, lifelogUrl: LIFELOG_URL, site: SITE,
  });
  assert.doesNotMatch(html, /class="discourse"/);
});
