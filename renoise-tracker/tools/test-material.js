// test-material.js — material-layer checks (dec 13 2026 pilot,
// extended to all eleven themes in the dec 13 batch, oz
// approved ~15:58 cst). cases: tests/spec/material-layer.ptest.
// what this proves:
//  (1) static: the vendored stack is linked in order with one
//      cache version (panic-1) in index + player;
//      material.css is verbatim from ozmos343/themes;
//      themes-material.css regenerates byte-identical from the
//      central definitions for all ten trackist themes + hub
//      and carries material vars only (no colors, no component
//      rules); bindings are single-class/element weight with no
//      theme selectors and no !important, so bespoke reskins
//      win; reduced-motion is honored in material.css.
//  (2) identities + distinctness: each theme's signature over
//      the properties trackist binds (border roles/widths,
//      texture, heading/button typography, radius trio,
//      density, card shadow/border) — every pair of the eleven
//      differs in >= 4. line-height is NOT counted: nothing in
//      trackist renders --theme-typography-line-height, so
//      counting it would be a dead-var distinctness claim.
//  (3) cookie, every theme both directions: casu-theme
//      {theme: X} renders X (preferred font, default palette)
//      with X's material vars present and writes nothing on
//      load; picking X writes cookie theme X untranslated;
//      {theme: paper} falls back to renoise, cookie untouched
//      (also pinned in test-themes.js).
// visual feel is NOT proven here — that is a browser/device
// check (tools/screenshot-material-batch.js + oz's phone).
// usage: node tools/test-material.js (exit 0 = all pass)
// jsdom resolved from ~/workspace/jsdom-test, like test-themes.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { JSDOM, CookieJar } =
  require('/home/hatch/workspace/jsdom-test/node_modules/jsdom');

const DIR = path.resolve(__dirname, '..');
const THEMES_REPO = process.env.THEMES_REPO || '/home/hatch/workspace/themes';
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}
function read(p) { return fs.readFileSync(path.join(DIR, p), 'utf8'); }

// trackist order (js/themes.js THEMES), with preferred font and
// default palette per theme (hub: no palette).
const THEMES = [
  ['renoise', 'gohu', 'renoise'],
  ['fasttracker2', 'proggyclean', 'tango-dark'],
  ['impulse', '3270', 'tomorrow-night'],
  ['protracker', 'bigblueterm', 'amiga'],
  ['milky', 'mononoki', 'one-dark'],
  ['lsdj', 'heavydata', 'gameboy'],
  ['famitracker', 'departuremono', 'nes'],
  ['deflemask', 'hack', 'night-owl'],
  ['sunvox', 'monoid', 'oxocarbon'],
  ['nanoloop', 'gohu', 'p4-white'],
  ['hub', 'gohu', null],
];

const indexHtml = read('index.html');
const playerHtml = read('player.html');
const materialCss = read('material.css');
const themesMaterialCss = read('themes-material.css');
const bindingsCss = read('material-bindings.css');
const themesCss = read('themes.css');
const themesJs = read('js/themes.js');

// ---------------------------------------------------------------- links
for (const [name, html] of [['index.html', indexHtml], ['player.html', playerHtml]]) {
  const order = ['style.css', 'themes-material.css', 'themes.css',
    'material.css', 'material-bindings.css']
    .map((f) => html.indexOf(`href="./${f}?v=`));
  check(`${name}: material stack linked in order around themes.css`,
    order.every((i) => i >= 0) &&
    order.every((v, i) => i === 0 || order[i - 1] < v), order.join(','));
  const versions = [...html.matchAll(/\?v=([A-Za-z0-9-]+)/g)].map((m) => m[1]);
  check(`${name}: one uniform cache version, 14 refs (panic-1)`,
    versions.length === 14 && new Set(versions).size === 1 &&
    versions[0] === 'panic-1', versions.join(','));
}
check('js/app.js: keyboard import carries the same cache version',
  read('js/app.js').includes("from './keyboard.js?v=panic-1'"));

// ---------------------------------------------------------------- vendoring
check('material.css: provenance header names source + commit',
  materialCss.startsWith('/* vendored from ozmos343/themes material.css @ 9388ec0'));
if (fs.existsSync(path.join(THEMES_REPO, 'material.css'))) {
  const central = fs.readFileSync(path.join(THEMES_REPO, 'material.css'), 'utf8');
  check('material.css: verbatim below the provenance header',
    materialCss.endsWith(central) &&
    materialCss.length > central.length);
  try {
    execSync('python3 tools/gen-themes-material.py --check',
      { cwd: DIR, encoding: 'utf8' });
    check('themes-material.css: regenerates byte-identical from central definitions', true);
  } catch (e) {
    check('themes-material.css: regenerates byte-identical from central definitions',
      false, String(e.stdout || e));
  }
} else {
  console.log('SKIP central-repo checks (themes repo not at ' + THEMES_REPO + ')');
}
check('themes-material.css: regen header + all eleven themes, no others',
  themesMaterialCss.includes('GENERATED by tools/gen-themes-material.py') &&
  (themesMaterialCss.match(/:root\[data-theme="/g) || []).length === THEMES.length &&
  THEMES.every(([t]) => themesMaterialCss.includes(`:root[data-theme="${t}"]`)));
check('themes-material.css: no color vars (palettes stay local, picks unpinned)',
  !/--bg-|--text-|--accent-|--border-color:/.test(themesMaterialCss));
check('themes-material.css: no trailing component rules (bespoke reskin wins)',
  !/::selection|:focus-visible|\] button|\] h1/.test(themesMaterialCss));
check('themes.css: local palette rules still present (defaults + library)',
  THEMES.filter(([, , p]) => p)
    .every(([, , p]) => themesCss.includes(`:root[data-palette="${p}"]`)) &&
  themesCss.includes(':root[data-palette="dracula"]'));

// ---------------------------------------------------------------- bindings
const bindingCode = bindingsCss.replace(/\/\*[\s\S]*?\*\//g, '');
check('bindings: no theme selectors (material is theme-agnostic)',
  !/data-theme/.test(bindingCode));
check('bindings: no !important (bespoke keeps the last word)',
  !/!important/.test(bindingCode));
check('bindings: covers header/footer/drawer/sheets/panels/separators/nano/logo/controls',
  ['header {', 'footer {', '#side-menu {', '#piano-sheet, #field-sheet {',
   '.sidebar {', '.theme-panel {', '.sidebar-content {', '.sidebar-tab-bar',
   '.track-headers-container {', '.nano-step {', '.logo-badge {',
   'button, input, select, textarea {',
   'input[type="checkbox"], input[type="range"], input[type="file"]']
    .every((s) => bindingCode.includes(s)));
check('bindings: batch roles — sheet radius, card shadow, pill badges',
  bindingCode.includes('var(--theme-radius-sheet, 0px)') &&
  bindingCode.includes('.share-sheet {') &&
  bindingCode.includes('box-shadow: var(--theme-card-shadow, none)') &&
  bindingCode.includes('.pos-indicator {') &&
  bindingCode.includes('.edit-mode-badge {'));
check('bindings: neutral fallbacks are trackist base values',
  bindingCode.includes('border-radius: var(--theme-radius-control, 3px)') &&
  bindingCode.includes('border-color: var(--theme-control-border-color, var(--border-color))') &&
  bindingCode.includes('padding: var(--theme-density-row-padding-y, 8px)') &&
  bindingCode.includes('var(--theme-border-emphasis-width, 2px)') &&
  bindingCode.includes('var(--theme-border-width, 1px)'));
check('material.css: prefers-reduced-motion kills every slot',
  /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?body::before,[\s\S]*?html\.theme-enter body,[\s\S]*?animation: none !important;/.test(materialCss));
check('material.css: texture layer is fixed, behind content, non-interactive',
  /body::before \{[^}]*position: fixed;[^}]*z-index: -1;[^}]*pointer-events: none;/.test(materialCss));

// ---------------------------------------------------------------- signatures
function themeVars(id) {
  const m = themesMaterialCss.match(new RegExp(
    ':root\\[data-theme="' + id + '"\\] \\{([\\s\\S]*?)\\n\\}'));
  const vars = {};
  for (const [, k, v] of (m ? m[1] : '').matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    vars[k] = v.trim();
  }
  return vars;
}
// only properties material.css + material-bindings.css render.
const SIGNATURE_KEYS = [
  '--theme-border-width', '--theme-border-emphasis-width',
  '--theme-border-panel-style', '--theme-border-control-style',
  '--theme-border-separator-style', '--theme-texture-image',
  '--theme-texture-opacity', '--theme-typography-heading-case',
  '--theme-typography-heading-letter-spacing',
  '--theme-heading-text-shadow', '--theme-typography-button-case',
  '--theme-typography-button-letter-spacing',
  '--theme-radius-control', '--theme-radius-card',
  '--theme-radius-sheet', '--theme-density-row-padding-y',
  '--theme-card-shadow', '--theme-card-border-width',
];
const signatures = {};
for (const [t] of THEMES) signatures[t] = themeVars(t);
check('every theme defines every signature var',
  THEMES.every(([t]) => SIGNATURE_KEYS.every((k) => signatures[t][k] !== undefined)),
  THEMES.filter(([t]) => SIGNATURE_KEYS.some((k) => signatures[t][k] === undefined))
    .map(([t]) => t).join(','));

const pairs = [];
for (let i = 0; i < THEMES.length; i++) {
  for (let j = i + 1; j < THEMES.length; j++) {
    const a = THEMES[i][0], b = THEMES[j][0];
    const diffs = SIGNATURE_KEYS.filter((k) => signatures[a][k] !== signatures[b][k]);
    pairs.push([diffs.length, a, b]);
    check(`distinctness: ${a} vs ${b} differ in >= 4 material properties (${diffs.length})`,
      diffs.length >= 4, diffs.join(' '));
  }
}
pairs.sort((x, y) => x[0] - y[0]);
console.log('closest pairs:', pairs.slice(0, 5)
  .map(([n, a, b]) => `${a}/${b}=${n}`).join(' '));

// identity spot checks, from the central definitions (batch table
// in themes ROLLOUT-AUDIT-2026-12-13.md).
const S = signatures;
check('renoise material: glossy rounded radii, no texture, uppercase heading',
  S.renoise['--theme-radius-control'] === '5px' &&
  S.renoise['--theme-radius-card'] === '6px' &&
  S.renoise['--theme-radius-sheet'] === '9px' &&
  S.renoise['--theme-texture-image'] === 'none' &&
  S.renoise['--theme-typography-heading-case'] === 'uppercase');
check('fasttracker2 material: double/inset/double bevel roles, 3px, square',
  S.fasttracker2['--theme-border-panel-style'] === 'double' &&
  S.fasttracker2['--theme-border-control-style'] === 'inset' &&
  S.fasttracker2['--theme-border-separator-style'] === 'double' &&
  S.fasttracker2['--theme-border-width'] === '3px' &&
  S.fasttracker2['--theme-radius-card'] === '0px');
check('impulse material: inset/outset/groove bevels, paper texture',
  S.impulse['--theme-border-panel-style'] === 'inset' &&
  S.impulse['--theme-border-control-style'] === 'outset' &&
  S.impulse['--theme-border-separator-style'] === 'groove' &&
  S.impulse['--theme-texture-kind'] === 'paper');
check('protracker material: outset controls, halftone texture',
  S.protracker['--theme-border-control-style'] === 'outset' &&
  S.protracker['--theme-texture-kind'] === 'halftone' &&
  S.protracker['--theme-border-emphasis-width'] === '3px');
check('milky material: pill controls, roomy density, sentence-case heading',
  S.milky['--theme-radius-control'] === '999px' &&
  S.milky['--theme-radius-card'] === '14px' &&
  S.milky['--theme-density-row-padding-y'] === '13px' &&
  S.milky['--theme-typography-heading-case'] === 'none');
check('lsdj material: thick square, grid texture, offset heading shadow, uppercase',
  S.lsdj['--theme-border-width'] === '3px' &&
  S.lsdj['--theme-radius-card'] === '0px' &&
  S.lsdj['--theme-texture-kind'] === 'grid' &&
  S.lsdj['--theme-heading-text-shadow'].includes('3px 3px 0') &&
  S.lsdj['--theme-typography-heading-case'] === 'uppercase');
check('famitracker material: scanlines, offset heading shadow, 2px solid',
  S.famitracker['--theme-texture-kind'] === 'scanlines' &&
  S.famitracker['--theme-heading-text-shadow'].includes('3px 3px 0') &&
  S.famitracker['--theme-border-width'] === '2px');
check('deflemask material: 6px emphasis, accent-edge card shadow, grid',
  S.deflemask['--theme-border-emphasis-width'] === '6px' &&
  S.deflemask['--theme-card-shadow'].includes('inset 6px 0 0') &&
  S.deflemask['--theme-texture-kind'] === 'grid');
check('sunvox material: dashed roles everywhere, halftone, glow heading',
  S.sunvox['--theme-border-panel-style'] === 'dashed' &&
  S.sunvox['--theme-border-control-style'] === 'dashed' &&
  S.sunvox['--theme-border-separator-style'] === 'dashed' &&
  S.sunvox['--theme-texture-kind'] === 'halftone' &&
  S.sunvox['--theme-heading-text-shadow'].includes('0 0 12px'));
check('nanoloop material: thin, no texture/shadow, wide heading tracking',
  S.nanoloop['--theme-border-width'] === '1px' &&
  S.nanoloop['--theme-texture-image'] === 'none' &&
  S.nanoloop['--theme-heading-text-shadow'] === 'none' &&
  S.nanoloop['--theme-typography-heading-letter-spacing'] === '.18em');
check('hub material: living texture (resting halftone), chroma heading shadow, 2px boxed',
  S.hub['--theme-texture-kind'] === 'living' &&
  S.hub['--theme-texture-resting'] === 'halftone' &&
  S.hub['--theme-anim-theme-enter-name'] === 'glyph-settle' &&
  S.hub['--theme-heading-text-shadow'].includes('2px 0') &&
  S.hub['--theme-border-width'] === '2px' &&
  S.hub['--theme-typography-button-case'] === 'uppercase');

// ---------------------------------------------------------------- cookie
const stripExports = (src) => src.replace(/^export\s+/gm, '');
function makeThemesDom(cookie) {
  const jar = new CookieJar();
  if (cookie) {
    jar.setCookieSync('casu-theme=' +
      encodeURIComponent(JSON.stringify(cookie)) +
      '; Domain=.casuconsulto.click; Path=/',
      'https://trackist.casuconsulto.click/');
  }
  const d = new JSDOM(indexHtml, {
    url: 'https://trackist.casuconsulto.click/',
    pretendToBeVisual: true, runScripts: 'dangerously', cookieJar: jar,
  });
  const bootState = { ...d.window.document.documentElement.dataset };
  const s = d.window.document.createElement('script');
  s.textContent = stripExports(themesJs);
  d.window.document.body.appendChild(s);
  const readCookie = () => {
    const m = d.window.document.cookie.match(/casu-theme=([^;]+)/);
    return m ? JSON.parse(decodeURIComponent(m[1])) : null;
  };
  const rawCookie = () => {
    const m = d.window.document.cookie.match(/casu-theme=([^;]+)/);
    return m ? m[1] : null;
  };
  return { window: d.window, T: d.window.TrackistThemes, bootState, readCookie, rawCookie };
}
const ds = (w) => w.document.documentElement.dataset;

// direction 1: cookie {theme:X} renders X + material vars, no write.
for (const [theme, font, palette] of THEMES) {
  const state = { v: 1, theme, random: false, palettes: {},
    font: null, fontLock: false };
  const raw = encodeURIComponent(JSON.stringify(state));
  const { window: w, bootState, rawCookie } = makeThemesDom(state);
  check(`cookie ${theme}: boot + restore render ${theme}/${font}/${palette || 'no-palette'}`,
    bootState.theme === theme && ds(w).theme === theme &&
    ds(w).font === font &&
    (palette ? ds(w).palette === palette : ds(w).palette === undefined),
    JSON.stringify({ bootState, now: { ...ds(w) } }));
  check(`cookie ${theme}: material vars present for the rendered theme`,
    SIGNATURE_KEYS.every((k) => signatures[theme][k] !== undefined) &&
    themesMaterialCss.includes(`:root[data-theme="${theme}"]`));
  check(`cookie ${theme}: load writes nothing (byte-identical)`,
    rawCookie() === raw);
}
// direction 2: picking X writes cookie theme X untranslated.
{
  const { T, readCookie } = makeThemesDom(null);
  for (const [theme, , palette] of THEMES) {
    T.applyTheme(theme);
    const c = readCookie();
    check(`pick ${theme}: cookie written theme=${theme} (no translation)`,
      !!c && c.theme === theme && c.random === false &&
      (palette ? c.palettes[theme] === palette
               : c.palettes[theme] === undefined),
      JSON.stringify(c));
  }
}
{
  const state = { v: 1, theme: 'paper', random: false,
    palettes: { terminal: 'dracula' }, font: null, fontLock: false };
  const raw = encodeURIComponent(JSON.stringify(state));
  const { window: w, rawCookie } = makeThemesDom(state);
  check('cookie paper: renoise fallback, cookie byte-identical',
    ds(w).theme === 'renoise' && rawCookie() === raw);
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
