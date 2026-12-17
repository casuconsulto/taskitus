// test-theme-adoption.mjs — theme selector rollout adoption checks
// (dec 13 2026, batch a2). node fs only: node tests/test-theme-adoption.mjs
// contract: ozmos343/themes CONTRACT.md. boot inline, themes-hub.css
// after site css, hosted selector, theme-selector.js wiring, all 14
// themes vendored, no legacy theme-toggle.js, no autocomplete="off".
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CFG = {"host": "hub", "pages": ["index.html"], "gate": true, "extra": [["hub magenta override", ":root[data-theme=\"hub\"]{--magenta:#FF00C8;--pink:#FF00C8;"], ["hub button pre-hidden", "id=\"themeToggle\" hidden"]]};
const DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; } else { fail++; console.log('FAIL', name); }
}
const FONTS = 'gohu,bigblueterm,shuretechmono,system,proggyclean,3270,lekton,daddytimemono,hack,fantasquesansm,mononoki,heavydata,departuremono,monoid';
let pages = [...CFG.pages];
if (CFG.glob) {
  const [sub] = CFG.glob.split('/');
  pages.push(...readdirSync(join(DIR, sub)).filter(f => f.endsWith('.html')).sort().map(f => `${sub}/${f}`));
}
ok(pages.length >= CFG.pages.length, 'pages found');

for (const page of pages) {
  const html = readFileSync(join(DIR, page), 'utf8');
  const at = (s) => html.indexOf(s);
  ok(html.includes(`<script data-host="${CFG.host}" data-default-theme="hub" data-fonts="${FONTS}">`), `${page}: boot snippet host/default/fonts`);
  ok(html.includes('casu-theme') && html.includes('casuconsulto-theme'), `${page}: boot reads cookie + legacy key`);
  ok(at('data-host=') > -1 && at('data-host=') < at('/assets/shared/css/themes-hub.css'), `${page}: boot before themes css`);
  if (CFG.inlineCss) {
    ok(at('</style>') > -1 && at('</style>') < at('/assets/shared/css/themes-hub.css'), `${page}: themes css after inline site css`);
  } else {
    ok(at('/assets/site.css') > -1 && at('/assets/site.css') < at('/assets/shared/css/themes-hub.css'), `${page}: themes css after site.css`);
  }
  ok(at('/assets/shared/css/themes-hub.css') < at('https://themes.casuconsulto.click/selector.css'), `${page}: hosted selector.css after themes css`);
  ok(html.includes('<script src="https://themes.casuconsulto.click/selector.js" async></script>'), `${page}: hosted selector.js async (cannot stall pet gate)`);
  const gate = CFG.gate ? ' data-gate="pet" data-pokes="7"' : '';
  ok(html.includes(`<script src="/assets/shared/js/theme-selector.js" data-host="${CFG.host}" data-default-theme="hub"${gate} defer></script>`), `${page}: theme-selector wiring${CFG.gate ? ' + pet gate' : ''}`);
  ok(!html.includes('src="/assets/shared/js/theme-toggle.js"'), `${page}: no legacy theme-toggle.js`);
  ok(!html.includes('autocomplete="off"'), `${page}: no autocomplete=off`);
  ok(html.includes('id="themeToggle"') && html.includes('◐ theme</button>'), `${page}: theme button`);
  for (const [name, needle] of CFG.extra) ok(html.includes(needle), `${page}: ${name}`);
}

// vendored assets: 14 themes, selector helper, fonts
const css = readFileSync(join(DIR, 'assets/shared/css/themes-hub.css'), 'utf8');
const themes = new Set([...css.matchAll(/:root\[data-theme="([\w-]+)"\]/g)].map(m => m[1]));
ok(themes.size === 24, `24 themes vendored (got ${themes.size})`);
for (const t of ['hub', 'paper', 'bbs']) ok(themes.has(t), `theme ${t} present`);
const bg = (t) => (css.match(new RegExp(`:root\\[data-theme="${t}"\\] \\{[^}]*--bg: ([^;]+);`)) || [])[1];
ok(bg('hub') && bg('paper') && bg('bbs') && new Set([bg('hub'), bg('paper'), bg('bbs')]).size === 3,
   `hub/paper/bbs --bg differ (${bg('hub')}/${bg('paper')}/${bg('bbs')})`);
ok(existsSync(join(DIR, 'assets/shared/js/theme-selector.js')), 'theme-selector.js vendored');
for (const f of ['gohufont-uni-14.woff2', 'bigblueterm-regular.woff2', 'mononoki-regular.woff2', 'symbols-regular.woff2'])
  ok(existsSync(join(DIR, 'assets/fonts', f)), `font ${f} vendored`);
ok(css.includes('.casu-theme-panel') && css.includes('max-height:92dvh'), 'selector panel css (phone bottom sheet)');
if (CFG.gate) ok(css.includes('.casu-pet'), 'pet mini-glitch css');

// living background engine, site mode (dec 13 2026, oz: hub keeps
// the living background under every theme, retuned; off freezes).
{
  const html = readFileSync(join(DIR, 'index.html'), 'utf8');
  const shell = readFileSync(join(DIR, 'api/_hub-shell.html'), 'utf8');
  ok(existsSync(join(DIR, 'assets/shared/js/living-engine.js')), 'living-engine.js vendored');
  ok(existsSync(join(DIR, 'assets/shared/css/living-engine.css')), 'living-engine.css vendored');
  ok(html.includes('/assets/shared/css/living-engine.css'), 'index links living-engine.css');
  ok(html.includes('src="/assets/shared/js/living-engine.js" data-mode="site" data-off="freeze"'), 'index engine site mode, off freezes');
  ok(html.includes('data-storage-key="hub:living-bg"'), 'index engine storage key');
  ok(html.includes('data-quiet-sel=".toolbar, .card,'), 'index engine quiet zones');
  ok(!html.includes('glyph-field.js') && !html.includes('living-background.js'), 'index: old glyph/living scripts gone');
  ok(!html.includes('living-background.css'), 'index: old living css gone');
  ok(html.includes('id="bgToggle"'), 'bg toggle kept');
  ok(shell === html, 'api shell byte-identical to index');
  // material ambient must survive site mode (oz dec 15 2026:
  // synthwave had no movement on hub home). html.living-on kills
  // body::before (texture + --theme-anim-ambient) to stop the
  // living resting texture double-painting the glyph field; that
  // suppression is only for living-kind themes. site mode runs
  // under every theme, so gating living-on on active alone
  // stills synthwave's grid-scroll (and every animated theme).
  const engine = readFileSync(join(DIR, 'assets/shared/js/living-engine.js'), 'utf8');
  ok(engine.includes("root.classList.toggle('living-on',\n      active && enabled && params.kind === 'living');"),
     'living-on gated on living-kind theme, not site-mode active');
  ok(css.includes('--theme-anim-ambient: theme-anim-grid-scroll 12s'),
     'synthwave ambient token vendored');
  ok(css.includes('@keyframes theme-anim-grid-scroll'),
     'grid-scroll keyframes vendored');
  ok(css.includes('animation: var(--theme-anim-ambient,'),
     'material body::before binds ambient slot');
}

console.log(`${CFG.host}: ${pass} passed, ${fail} failed (${pages.length} pages)`);
process.exit(fail ? 1 : 0);
