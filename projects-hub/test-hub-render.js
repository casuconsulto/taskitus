#!/usr/bin/env node
/**
 * Test suite for the hub preview renderer (api/_hub-render.js).
 *
 * Run: node test-hub-render.js
 * Exits non-zero on any failure. No dependencies.
 *
 * The bar is parity with the live hand-edited page: the seed must
 * render the same cards, counts, and rows the page carries today.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const R = require('./api/_hub-render');

const here = __dirname;
const seed = JSON.parse(fs.readFileSync(path.join(here, 'registry-seed.json'), 'utf8'));
const indexHtml = fs.readFileSync(path.join(here, 'index.html'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL: ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(name, got, want) {
  check(name, got === want, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
}

// --- escaping ---
eq('escHtml', R.escHtml('<a & b>'), '&lt;a &amp; b&gt;');
eq('escAttr', R.escAttr('a "b" <c>'), 'a &quot;b&quot; &lt;c&gt;');

// --- search text matches the live pre-rendered convention ---
const trackist = seed.projects.find(p => p.id === 'trackist');
check('searchText repo tail', R.searchText(seed, trackist).endsWith('open trackist source github'),
  R.searchText(seed, trackist).slice(-60));
const noRepo = seed.projects.find(p => !p.repo && p.link);
check('searchText no-repo has no source tail', !R.searchText(seed, noRepo).includes('source github'));

// --- badge tones ---
check('badge green', R.badgeFor({ tone: 'green', status: 'Live' }, '').includes('class="badge">● Live'));
check('badge amber', R.badgeFor({ tone: 'amber', status: 'WIP' }, '').includes('class="badge amber">◆ WIP'));
check('badge plain', R.badgeFor({ tone: 'plain', status: 'Idea' }, '').includes('class="badge plain">◇ Idea'));

// --- cards from the real seed ---
check('seed project count sane', seed.projects.length >= 31, String(seed.projects.length));
const N = seed.projects.length;
// dec 13 2026: live-surface projects since dec 11 carry cards
['aohell','audio-ransom-note','discourse','casuconsulto-game','totp-vault'].forEach(id => {
  const p = seed.projects.find(x => x.id === id);
  check('card exists: ' + id, !!p);
  if (p) check('card repo link: ' + id, R.cardLinks(p).some(l => /github\.com\/ozmos343\//.test(l.url)));
});
eq('seed updated is dec 13 2026', seed.updated, 'Dec 13, 2026');
const featured = seed.projects.find(p => p.featured);
check('featured exists', !!featured);
const featHtml = R.renderFeatured(seed, featured);
check('featured has fact list', featHtml.includes('fact-list') && featHtml.includes('<b>Filed under</b>'));
check('featured has no num', !featHtml.includes('class="num"'));
const firstCard = R.renderCard(seed, seed.projects[1], 2);
check('card num zero-padded', firstCard.includes('<span class="num">02</span>'));
check('card data-cat', firstCard.includes('data-cat="' + seed.projects[1].categories.join(' ') + '"'));
const repoCard = R.renderCard(seed, trackist, 19);
check('repo card links repo', repoCard.includes('https://github.com/ozmos343/trackist'));
check('repo card link label', repoCard.includes('Source on GitHub</a>'));
const yung = seed.projects.find(p => p.id === 'yung-innanet-archive');
check('yung innanet links override in seed', Array.isArray(yung.links) && yung.links.length === 3);
const yungCard = R.renderCard(seed, yung, 13);
eq('yung innanet renders 3 proj-links', (yungCard.match(/proj-link/g) || []).length, 3);
check('searchText override honored', R.searchText(seed, Object.assign({}, yung, { searchText: 'override text' })) === 'override text');
check('cardLinks falls back to link+repo', R.cardLinks(trackist).length === 2);

// --- stats / chips / count ---
check('stats computes project count', R.renderStats(seed).includes('<b>' + N + '</b>'));
check('stats keeps other values', R.renderStats(seed).includes('<b>252</b>'));
const chips = R.renderChips(seed);
eq('chip count (all + 6 categories)', (chips.match(/chip-btn/g) || []).length, 7);
check('first chip pressed', chips.includes('data-filter="all" aria-pressed="true"'));

// --- now rows: html/mirror pass through, plain text escapes ---
const nowHtml = R.renderNow({ now: [
  { label: 'A', title: 'T', text: 'plain <text>' },
  { label: 'B', title: 'U', text: 'x', html: 'rich <a href="https://e.example">link</a>', mirror: 'second' },
]});
check('now plain text escaped', nowHtml.includes('plain &lt;text&gt;'));
check('now html passes through', nowHtml.includes('rich <a href="https://e.example">link</a>'));
check('now mirror renders', nowHtml.includes('mirror-line') && nowHtml.includes('second'));

// --- computed github rows ---
const syntheticRepos = [
  { name: 'trackist', description: 'card-linked, must drop', language: 'JavaScript', url: 'https://github.com/ozmos343/trackist', pushedAt: '2026-12-11T00:00:00Z', visibility: 'PUBLIC' },
  { name: 'ozmos-343', description: 'excluded', language: 'Rust', url: 'u', pushedAt: '2026-12-11T00:00:00Z', visibility: 'PUBLIC' },
  { name: 'ozmos343', description: 'excluded', language: null, url: 'u', pushedAt: '2026-12-11T00:00:00Z', visibility: 'PUBLIC' },
  { name: 'secret-thing', description: 'private, must drop', language: 'Python', url: 'u', pushedAt: '2026-12-11T00:00:00Z', visibility: 'PRIVATE' },
  { name: 'older-repo', description: 'older', language: 'Python', url: 'https://github.com/ozmos343/older-repo', pushedAt: '2026-12-01T00:00:00Z', visibility: 'PUBLIC' },
  { name: 'newer-repo', description: '', language: 'Rust', url: 'https://github.com/ozmos343/newer-repo', pushedAt: '2026-12-10T00:00:00Z', visibility: 'PUBLIC' },
];
const rows = R.computeGithubRows(seed, syntheticRepos);
eq('computed rows keep only unlinked public', rows.map(r => r.name).join(','), 'newer-repo,older-repo');
eq('language uppercased', rows[0].language, 'RUST');
eq('empty description stays empty', rows[0].description, '');
check('rows markup', R.renderGithubRows(rows).includes('<div class="when">RUST</div>'));

// --- template extraction from the real page ---
let template = null;
try { template = R.extractTemplate(indexHtml); } catch (e) { check('extractTemplate runs', false, e.message); }
if (template) {
  check('template drops hand cards', !template.includes('data-search="essays'));
  check('template keeps shell', template.includes('id="gridMount"') && template.includes('living-engine.js'));
  check('template drops baked HUB_DATA', !template.includes('"featured": true') && !template.includes('featured: true'));
}

// --- full page render from seed + synthetic repos ---
// rearchitecture shape (REARCHITECTURE.md dec 19 2026): featured
// five big + seven paged sections of compact cards. merged total
// T = seed projects + layout extraCards the seed lacks (sigsegv).
if (template) {
  const page = R.renderPage(template, seed, syntheticRepos);
  const merged = R.mergeLayout(seed);
  const T = merged.ordered.length;
  eq('rendered featured-five articles', (page.match(/<article class="card featured-card"/g) || []).length, 5);
  eq('rendered compact articles', (page.match(/<article class="card compact/g) || []).length, T - 5);
  eq('rendered sections', (page.match(/data-section="/g) || []).length, 7);
  check('section pagers rendered', (page.match(/data-section-pager>/g) || []).length >= 6);
  check('sigsegv card present from layout extraCards', page.includes('Play sigsegv (preview)'));
  check('no unfiled cards in seed render', !page.includes('data-unfiled'));
  check('count line computed', page.includes(T + ' projects — featured five up top'));
  eq('meta count computed x3', (page.match(new RegExp('— ' + T + ' projects and works in progress', 'g')) || []).length, 3);
  check('updated tag filled', page.includes('updated ' + seed.updated));
  check('now tag filled', page.includes('as of ' + seed.updated));
  check('github rows computed in page', page.includes('>newer-repo</a>') && !page.includes('secret-thing'));
  check('no placeholder tokens left', !page.includes('<!--hub:') && !page.includes('{{hub:'));
  check('HUB_DATA injected as json', page.includes('var HUB_DATA = {"updated"'));
  // injected JS must parse, in dom order (titlebar script maps by position)
  const m = page.match(/var HUB_DATA = (\{.*?\});\n/s);
  const injected = m && JSON.parse(m[1]);
  check('injected HUB_DATA parses at merged total', !!injected && injected.projects.length === T);
  eq('injected order starts with featured five',
    injected && injected.projects.slice(0, 5).map(p => p.id).join(','),
    'trackist,gigglebitch,kinesys,wordspace,sigsegv');
  // structural balance of the rendered grid region
  const gridStart = page.indexOf('id="gridMount"');
  const gridEnd = page.indexOf('id="emptyState"');
  const grid = page.slice(gridStart, gridEnd);
  eq('grid articles balanced', (grid.match(/<article/g) || []).length, (grid.match(/<\/article>/g) || []).length);
}

// --- github overrides (registry override table, PROGRAMMATIC.md) ---
const overrideSeed = Object.assign({}, seed, { githubOverrides: {
  'older-repo': { description: 'hand copy wins', language: 'HTML', sort: 1 },
  'newer-repo': { sort: 2 },
}});
const orows = R.computeGithubRows(overrideSeed, syntheticRepos);
eq('activity order wins, override sort ignored', orows.map(r => r.name).join(','), 'newer-repo,older-repo');
check('rows carry pushedAt', orows[0].pushedAt === '2026-12-10T00:00:00Z');
eq('override description wins', orows[1].description, 'hand copy wins');
eq('override language wins', orows[1].language, 'HTML');
eq('no override keeps api values', orows[0].language, 'RUST');
check('seed carries github overrides', !!seed.githubOverrides && Object.keys(seed.githubOverrides).length >= 17);

// --- github paging: 5 per page, pager controls, no-js shows all ---
const manyRows = Array.from({length: 12}, (_, i) => ({
  name: 'repo-' + i, language: 'RUST', description: 'd' + i,
  url: 'https://github.com/ozmos343/repo-' + i, pushedAt: '2026-12-01T00:00:00Z',
}));
const paged = R.renderGithubRows(manyRows);
eq('all rows in markup (no-js)', (paged.match(/<div class="row" data-github-row>/g) || []).length, 12);
check('pager controls present', paged.includes('data-github-pager') &&
  paged.includes('data-github-prev') && paged.includes('data-github-next'));
check('pager buttons are real buttons', /<button[^>]*data-github-prev/.test(paged) &&
  /<button[^>]*data-github-next/.test(paged));
check('pager announces page', paged.includes('aria-live="polite"') && paged.includes('page 1 of 3'));
check('page size is 5', R.GITHUB_PAGE_SIZE === 5);
check('paging script present', paged.includes('data-github-pager-script'));
check('no rows pre-hidden in markup', !/<div class="row" data-github-row[^>]*hidden/.test(paged));

// --- render idempotence: build step may re-render its own output ---
if (template) {
  const once = R.renderPage(template, seed, syntheticRepos);
  const twice = R.renderPage(R.extractTemplate(once), seed, syntheticRepos);
  eq('render idempotent', twice, once);
}

// --- bundled preview data stays in sync (build-hub-preview.js) ---
const seedCopyPath = path.join(here, 'api', '_hub-seed.json');
if (fs.existsSync(seedCopyPath)) {
  // _hub-seed mirrors whatever the page rendered from: registry
  // bundle (dec 13 2026) or committed seed fallback. projects
  // must match one of them, never drift on its own.
  const copy = JSON.parse(fs.readFileSync(seedCopyPath, 'utf8'));
  const snapPath2 = path.join(here, 'registry-snapshot.json');
  const sources = [seed.projects];
  if (fs.existsSync(snapPath2)) sources.push(JSON.parse(fs.readFileSync(snapPath2, 'utf8')).projects);
  check('api seed copy projects match seed or registry snapshot',
    sources.some(p => JSON.stringify(p) === JSON.stringify(copy.projects)));
} else {
  check('api seed copy exists (run render-hub.js)', false);
}
const snapPath = path.join(here, 'api', '_hub-repos-snapshot.json');
if (fs.existsSync(snapPath)) {
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  check('snapshot repos all public', snap.repos.every(r => r.visibility === 'PUBLIC'));
  const snapRows = R.computeGithubRows(seed, snap.repos);
  check('snapshot computed rows exclude card-linked + exclusions',
    !snapRows.some(r => r.name === 'trackist' || r.name === 'ozmos-343' || r.name === 'ozmos343'));
  console.log('snapshot: ' + snap.repos.length + ' public repos -> ' + snapRows.length + ' computed github rows');
} else {
  check('repo snapshot exists (run build-hub-preview.js)', false);
}

// --- paging actually hides rows in a browser (oz dec 13 13:52) ---
// .row{display:grid} in site.css overrides the UA [hidden] rule,
// so setting r.hidden alone left all rows visible live while
// jsdom (no cascade) passed. the css must carry the guard.
const siteCss = fs.readFileSync(path.join(here, 'assets', 'site.css'), 'utf8');
check('site.css hides [hidden] github rows despite .row grid',
  /\[data-github-row\]\[hidden\]\s*\{[^}]*display\s*:\s*none/.test(siteCss));
check('pager script sets display too (belt and braces)',
  paged.includes('style.display'));
// numbered page selector: jump to any page (oz dec 13 13:52)
eq('numbered page buttons 1..3', (paged.match(/data-github-page="/g) || []).length, 3);
check('page buttons labelled', paged.includes('aria-label="go to page 2 of github projects"'));
check('current page marked in markup', /data-github-page="0"[^>]*aria-current="page"/.test(paged));
check('page buttons 44px targets', /data-github-page="0"[^>]*min-height:44px/.test(paged));

// --- easter egg pet covers the sysmark box (oz dec 13 13:52) ---
// desktop: .sysmark is a 40x40 pointer-events:none box at
// top:10px;left:10px. the pet glyph alone was ~27px offset from
// it, so pokes on the mark fell through. pet must be the box.
const themesCss = fs.readFileSync(path.join(here, 'assets', 'shared', 'css', 'themes-hub.css'), 'utf8');
const petRule = (themesCss.match(/\.casu-pet\{[^}]*\}/) || [''])[0];
check('pet hit area centered over sysmark', /top:2px/.test(petRule) && /left:2px/.test(petRule), petRule);
check('pet is 56x56 poke target (phone taps, dec 16)', /width:56px/.test(petRule) && /height:56px/.test(petRule), petRule);

// --- no hover flip: single-sided cards (oz dec 15 2026) ---
// mousing over cards flipped them to a second reading; annoying
// and harder to read. one side now. the back's only unique fact
// (category labels) rides the front as .card-meta; status, tags
// and the open link were already on the front.
check('card front carries filed-under meta',
  firstCard.includes('class="card-meta">filed under '));
check('card meta names the category label',
  firstCard.includes('filed under ' + R.catLabels(seed, seed.projects[1]).join(', ')));
check('no flip classes in page', !/flipped|face-b|face-a|tb-flip/.test(indexHtml));
check('no flip css', !/flipped|face-b|face-a|tb-flip|:has\(> \.titlebar:hover\)/.test(siteCss));
check('no hover transform on cards',
  !/\.card:hover[^{]*\{[^}]*transform/.test(siteCss) &&
  !/\.featured:hover[^{]*\{[^}]*transform/.test(siteCss));
check('titlebar is not a control',
  !indexHtml.includes('aria-label", "Flip card') &&
  indexHtml.includes('bar.setAttribute("aria-hidden", "true")'));
check('static cards carry card-meta',
  (indexHtml.match(/class="card-meta"/g) || []).length >= N - 1);

// --- rearchitecture layout assignment (REARCHITECTURE.md) ---
// every current registry card assigned exactly once, weights
// valid, featured five manual order, nothing dropped silently.
const snapData = JSON.parse(fs.readFileSync(path.join(here, 'registry-snapshot.json'), 'utf8'));
const snapMerged = R.mergeLayout({ projects: snapData.projects });
eq('snapshot merged total = registry + sigsegv', snapMerged.ordered.length, snapData.projects.length + 1);
eq('featured five manual order', snapMerged.featured.map(c => c.p.id).join(','),
  'trackist,gigglebitch,kinesys,wordspace,sigsegv');
check('no unfiled against current registry',
  snapMerged.sections.every(s => s.cards.every(c => !c.unfiled)));
eq('seven sections in oz order', snapMerged.sections.map(s => s.id).join(','),
  'music-audio,image-video-glitch,writing-words,games-toys,systems-infra-agents,daily-recovery-utility,archive-experiments');
check('weights are featured/standard/archive only',
  snapMerged.featured.every(c => c.weight === 'featured') &&
  snapMerged.sections.every(s => s.cards.every(c => c.weight === 'standard' || c.weight === 'archive')));
check('archive section is archive weight',
  snapMerged.sections[6].cards.every(c => c.weight === 'archive'));
check('gigglebitch copy is image compositor only',
  !/discord|moderation|admin/i.test(JSON.stringify(
    snapData.projects.find(p => p.id === 'gigglebitch'))));
// unassigned registry card: visible in archive, marked, not dropped
const withNew = R.mergeLayout({ projects: snapData.projects.concat([{
  id: 'brand-new-thing', title: 'Brand New', categories: ['builds'],
  status: 'Live', tone: 'green', summary: 'new', details: [], tags: [],
}]) });
const unfiled = withNew.sections[6].cards.filter(c => c.unfiled);
eq('unassigned card lands unfiled in archive', unfiled.map(c => c.p.id).join(','), 'brand-new-thing');
eq('unassigned card still counted', withNew.ordered.length, snapMerged.ordered.length + 1);

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
