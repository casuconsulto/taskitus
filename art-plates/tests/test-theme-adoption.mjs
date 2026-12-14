// tests/test-theme-adoption.mjs — casu themes selector adoption
// (dec 13 2026 rollout, batch a1). node, no deps beyond fs.
// run: node tests/test-theme-adoption.mjs
// contract: CONTRACT.md in ozmos343/themes. a selector that does
// not actually reskin the project is a fake finish, so this also
// proves hub/paper/terminal resolve to different --bg/--ink in
// the vendored css and that the project body consumes them.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'plates';
// adopted entry pages: all 34 html (index + plates/*)
const PAGES = readdirSync(ROOT, { recursive: true }).filter(f => f.endsWith('.html')).map(f => f.split('\\').join('/')).sort();
const BODY_CSS = 'assets/site.css'; // where body{background/color} lives
const NO_BUTTON = []; // every page carries #themeToggle (plates/index too, via gen.py)

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; } else { fail++; console.log('FAIL', label); }
}
const LEGACY_BOOT = 'window.localStorage.getItem("casuconsulto-theme");if(s==="light"';

for (const rel of PAGES) {
  const html = readFileSync(join(ROOT, rel), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  ok(head.includes(`data-host="${HOST}" data-default-theme="hub"`), rel + ': boot snippet host/default');
  ok(head.includes('casu-theme') && head.includes("'paper'"), rel + ': boot reads cookie + legacy light->paper');
  ok(!html.includes(LEGACY_BOOT), rel + ': legacy inline boot gone');
  const hubCss = head.indexOf('/assets/shared/css/themes-hub.css');
  ok(hubCss > 0, rel + ': themes-hub.css linked in head');
  const ownCss = Math.max(head.lastIndexOf('/assets/site.css'), head.lastIndexOf('</style>'));
  ok(hubCss > ownCss, rel + ': themes-hub.css after own css/inline tokens');
  ok(head.includes('https://themes.casuconsulto.click/selector.css'), rel + ': hosted selector.css');
  ok(head.includes('<script src="https://themes.casuconsulto.click/selector.js" defer></script>'), rel + ': hosted selector.js defer');
  ok(html.includes(`/assets/shared/js/theme-selector.js" data-host="${HOST}" data-default-theme="hub" defer`), rel + ': theme-selector helper wired');
  ok(!html.includes('theme-toggle.js'), rel + ': no theme-toggle.js reference');
  if (!NO_BUTTON.includes(rel)) ok(html.includes('id="themeToggle"'), rel + ': #themeToggle button stays');
  ok(!html.includes('autocomplete="off"'), rel + ': no autocomplete="off"');
}

// vendored theme css: all 16 catalogue themes + panel + fonts
// (lsdj/nanoloop extracted from trackist dec 13 2026, material pilot)
const css = readFileSync(join(ROOT, 'assets/shared/css/themes-hub.css'), 'utf8');
const themes = new Set([...css.matchAll(/:root\[data-theme="([^"]+)"\]/g)].map(m => m[1]));
ok(themes.size === 24, 'vendored css offers 24 themes (got ' + themes.size + ')');
for (const t of ['hub', 'paper', 'terminal', 'lsdj', 'nanoloop']) ok(themes.has(t), 'theme present: ' + t);
// material layer rides at the tail of themes-hub.css, verbatim from
// the themes repo: texture layer + role bindings present.
ok(css.includes('material layer: material.css from ozmos343/themes'), 'material.css appended to themes-hub.css');
ok(css.includes('body::before') && css.includes('--theme-texture-image'), 'material texture layer present');
ok(css.includes('[data-material="panel"]'), 'material panel role present');
ok(css.includes('@font-face{font-family:"HeavyData Nerd Font"'), 'heavydata @font-face vendored');
ok(css.includes(':root[data-font="heavydata"]'), 'heavydata data-font stack present');
ok(css.includes('.casu-theme-panel{position:fixed'), 'panel css vendored (phone: bottom sheet)');
ok(existsSync(join(ROOT, 'assets/shared/js/theme-selector.js')), 'theme-selector.js vendored');
const helper = readFileSync(join(ROOT, 'assets/shared/js/theme-selector.js'), 'utf8');
ok(helper.includes('opts.onApply = closePanel'), 'apply closes panel');
ok(helper.includes('opts.onCancel = closePanel'), 'cancel reverts and closes panel');
const fonts = readdirSync(join(ROOT, 'assets/fonts')).filter(f => f.endsWith('.woff2'));
ok(fonts.length === 19, '19 vendored font files (got ' + fonts.length + ')');
ok(fonts.includes('heavydata-regular.woff2'), 'heavydata font file vendored (lsdj preferred)');
// boot snippet knows the whole catalogue + the full font set, on
// every page: a lsdj/famitracker/sunvox pick must not fall back to
// hub (or a fallback font) on plates/NN.html. data-fonts must carry
// all 14 slugs in catalogue order, matching the selector FONTS list
// and the other hub-language adopters — plates shipped 12 (missing
// departuremono/monoid) dec 13 2026 because this only checked
// heavydata. exact-match, so a dropped/reordered slug fails loudly.
const EXPECTED_FONTS = 'gohu,bigblueterm,shuretechmono,system,proggyclean,3270,lekton,daddytimemono,hack,fantasquesansm,mononoki,heavydata,departuremono,monoid';
for (const rel of PAGES) {
  const html = readFileSync(join(ROOT, rel), 'utf8');
  ok(html.includes('"lsdj":{"font":"heavydata"') && html.includes('"nanoloop"'), rel + ': boot BOOT has lsdj/nanoloop');
  ok(html.includes('"famitracker":{"font":"departuremono"') && html.includes('"sunvox":{"font":"monoid"'), rel + ': boot BOOT has famitracker/sunvox');
  const m = html.match(new RegExp(`<script data-host="${HOST}" data-default-theme="hub" data-fonts="([^"]*)">`));
  ok(m && m[1] === EXPECTED_FONTS, rel + ': boot data-fonts is the full 14-font set (got ' + (m && m[1]) + ')');
}

// reskin proof: hub vs paper vs terminal --bg/--ink all differ,
// and the project body actually paints from those vars.
function varsFor(theme) {
  const block = css.match(new RegExp(':root\\[data-theme="' + theme + '"\\] \\{([^}]*)\\}'));
  const get = name => (block[1].match(new RegExp(name + ':\\s*([^;]+);')) || [])[1];
  return { bg: get('--bg'), ink: get('--ink') };
}
const v = { hub: varsFor('hub'), paper: varsFor('paper'), terminal: varsFor('terminal') };
ok(new Set([v.hub.bg, v.paper.bg, v.terminal.bg]).size === 3, '--bg differs hub/paper/terminal: ' + JSON.stringify(v));
ok(new Set([v.hub.ink, v.paper.ink, v.terminal.ink]).size === 3, '--ink differs hub/paper/terminal');
const bodyCss = readFileSync(join(ROOT, BODY_CSS), 'utf8');
ok(/background:\s*var\(--(bg|wall)\)/.test(bodyCss), BODY_CSS + ': body background from theme var');
ok(/color:\s*var\(--ink\)/.test(bodyCss), BODY_CSS + ': body color from --ink');

console.log(`theme adoption (${HOST}): ${pass} pass, ${fail} fail, ${PAGES.length} pages`);
process.exit(fail ? 1 : 0);
